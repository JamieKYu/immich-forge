"""Runs the selected enhancement stages in a sensible fixed order.

Order: dejpeg -> denoise -> colorize -> (face_restore + upscale).
  - dejpeg first (opt-in): JPEG blocking/ringing is part of the source as
    stored, so it's removed before anything brightens, smooths or enlarges it;
  - denoise next: it removes sensor noise on the original-resolution image so
    the later stages — colorize, face detection, and the upscaler especially —
    don't amplify it. It's tiled, so VRAM stays bounded on large sources;
  - colorize next gives the later stages real color to work with (DDColor runs
    at a fixed 512px internally, so its VRAM is independent of source size);
  - face_restore + upscale: when both are requested they run as ONE stage. Faces
    are detected/aligned on the original-resolution image (cheap, and it avoids
    detecting on a ~300MP post-upscale image, which OOMs the GPU), the background
    is upscaled by Real-ESRGAN, and the restored 512px face crops are pasted onto
    that upscaled canvas last. This keeps the *general* upscaler off the face
    pixels — running it over faces turns them waxy/"un-human". If only one of the
    two is requested it runs on its own (face restore in-place, or a plain
    upscale). Both are tiled, so VRAM stays bounded even for large outputs.

All stages exchange BGR uint8 ndarrays (OpenCV convention). A single GPU
semaphore is held for the whole pipeline so concurrent jobs don't OOM the card,
and the CUDA cache is released between stages to limit fragmentation.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Callable

import cv2
import numpy as np

from ..config import Settings
from ..schemas import ForgeOperations
from .colorize import Colorizer
from .dejpeg import JpegCleaner
from .denoise import Denoiser
from .face_restore import FaceRestorer
from .low_light import LowLightEnhancer
from .upscale import Upscaler

log = logging.getLogger("forge.pipeline")

ProgressCb = Callable[[float, str], None]


class Pipeline:
    def __init__(self, settings: Settings):
        self.settings = settings
        tile = settings.tile_size if settings.tile_size > 0 else 0
        self.upscaler = Upscaler(
            settings.upscale_backend, settings.weights_dir, settings.device, tile,
            settings.max_output_pixels,
        )
        self.face = FaceRestorer(
            settings.face_backend, settings.weights_dir, settings.device
        )
        self.colorizer = Colorizer(
            settings.colorize_backend, settings.weights_dir, settings.device
        )
        self.dejpeg = JpegCleaner(
            settings.dejpeg_backend, settings.weights_dir, settings.device, tile,
        )
        self.denoiser = Denoiser(
            settings.denoise_backend, settings.weights_dir, settings.device, tile,
            low_light=LowLightEnhancer(
                settings.low_light_backend, settings.weights_dir, settings.device,
                settings.low_light_max_pixels,
            ),
        )
        # Serialize GPU access across jobs.
        self._gpu = asyncio.Semaphore(settings.max_concurrent_gpu_jobs)

    @staticmethod
    def decode(data: bytes) -> np.ndarray:
        arr = np.frombuffer(data, np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("could not decode image bytes")
        return img

    @staticmethod
    def encode(img: np.ndarray, quality: int = 95) -> bytes:
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])
        if not ok:
            raise ValueError("could not encode image")
        return buf.tobytes()

    async def run(
        self, data: bytes, ops: ForgeOperations, progress: ProgressCb
    ) -> tuple[bytes, list[str]]:
        """Returns (encoded image, notes) — notes surface user-facing adjustments
        such as the upscale factor being clamped to the output-size limit."""
        async with self._gpu:
            # Heavy CPU/GPU work off the event loop.
            return await asyncio.to_thread(self._run_sync, data, ops, progress)

    def _run_sync(
        self, data: bytes, ops: ForgeOperations, progress: ProgressCb
    ) -> tuple[bytes, list[str]]:
        img = self.decode(data)
        h, w = img.shape[:2]
        if h * w > self.settings.max_image_pixels:
            raise ValueError(
                f"image too large ({w}x{h} > {self.settings.max_image_pixels}px)"
            )

        # When both are requested, face restoration and upscaling run as one
        # combined stage (faces pasted onto the upscaled background last, so the
        # general upscaler never touches face pixels). The standalone
        # face_restore stage is dropped in that case; the "upscale" stage does
        # both.
        combine = ops.face_restore and ops.upscale
        stages = [s for s, on in (
            ("dejpeg", ops.dejpeg),
            ("denoise", ops.denoise),
            ("colorize", ops.colorize),
            ("face_restore", ops.face_restore and not combine),
            ("upscale", ops.upscale),
        ) if on]
        if not stages:
            raise ValueError("no operations selected")

        notes: list[str] = []
        progress(0.0, "starting")
        for i, stage in enumerate(stages):
            progress(i / len(stages), stage)
            if stage == "dejpeg":
                img = self.dejpeg(img)
            elif stage == "denoise":
                img = self.denoiser(img, ops.denoise_strength, ops.low_light)
            elif stage == "colorize":
                img = self.colorizer(img)
            elif stage == "face_restore":
                img = self.face(img, ops.face_fidelity, blend=ops.face_blend)
            elif stage == "upscale":
                eff = self.upscaler.effective_factor(img, ops.upscale_factor)
                if eff < ops.upscale_factor:
                    sh, sw = img.shape[:2]
                    notes.append(
                        f"Upscale capped to ×{eff} (source {sw}×{sh}; ×{ops.upscale_factor} "
                        f"would exceed the {self.settings.max_output_pixels:,}px output limit)."
                    )
                if combine:
                    # Restore faces and upscale in one pass: the background is
                    # upscaled and the restored faces are pasted on top of it.
                    # Pass the clamped factor so the paste matches the note above
                    # (eff <= 1 degrades to an in-place restore, no upscale).
                    img = self.face(
                        img, ops.face_fidelity, eff, self.upscaler, blend=ops.face_blend
                    )
                else:
                    img = self.upscaler(img, ops.upscale_factor)
            log.info("stage %s done -> %s", stage, img.shape)
            self._free_gpu_cache()

        progress(1.0, "encoding")
        return self.encode(img), notes

    @staticmethod
    def _free_gpu_cache() -> None:
        """Release cached CUDA memory between stages to limit fragmentation."""
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except ImportError:
            pass
