// Pure helpers around ForgeOperations: what the UI shows vs. what the server
// is sent, plain-language labels, and server capability checks.

import {
  DEFAULT_OPERATIONS,
  type ForgeAnalysis,
  type ForgeOperations,
  type ModelsInfo,
} from './types'

// The UI treats "Reduce noise" and "Brighten dark photo" as independent
// switches, but the server only brightens inside its denoise stage (low_light
// runs first, then the denoised result is blended back toward the brightened
// input by denoise_strength). So "brighten only" is sent as denoise at
// strength 0 — brightened, not denoised. Works on every server version.
export function toRequest(ops: ForgeOperations): ForgeOperations {
  if (ops.low_light && !ops.denoise) {
    return { ...ops, denoise: true, denoise_strength: 0 }
  }
  return ops
}

// "Face restoration strength" slider <-> the two server knobs. The slider's
// value is the restoration amount on one linear scale, so every 0.05 step is
// a round setting: up to 1, CodeFormer runs at fidelity 1 and the value is how
// much of the restored face is blended over the original (10% at the left
// end); above 1, fidelity drops instead, to 0.75 at the right end. Even
// full-fidelity CodeFormer looks too sharp on most photos, and lower fidelity
// can reinvent the eyes.
export const FACE_STRENGTH_MIN = 0.1
export const FACE_STRENGTH_MAX = 1.25

const round2 = (x: number) => Math.round(x * 100) / 100

export function faceStrength(ops: ForgeOperations): number {
  const s = ops.face_blend < 1 ? ops.face_blend : 2 - ops.face_fidelity
  return round2(Math.min(FACE_STRENGTH_MAX, Math.max(FACE_STRENGTH_MIN, s)))
}

export function faceOpsForStrength(
  strength: number,
): Pick<ForgeOperations, 'face_fidelity' | 'face_blend'> {
  return strength < 1
    ? { face_fidelity: 1, face_blend: round2(strength) }
    : { face_fidelity: round2(2 - strength), face_blend: 1 }
}

// The server's suggested operations as a complete set, or null when the server
// doesn't do Auto mode (older servers omit `suggested`). The face strength
// knobs come from the extension's defaults: the server fills them with its own
// API defaults (fidelity 0.95, no blend), not a per-photo suggestion.
export function suggestedOperations(analysis: ForgeAnalysis | null): ForgeOperations | null {
  if (!analysis?.suggested) return null
  return {
    ...DEFAULT_OPERATIONS,
    ...analysis.suggested,
    face_fidelity: DEFAULT_OPERATIONS.face_fidelity,
    face_blend: DEFAULT_OPERATIONS.face_blend,
  }
}

// Plain-language summary of what will run, in the same order as the controls.
export function describeOperations(ops: ForgeOperations): string[] {
  return [
    ops.dejpeg && 'JPEG cleanup',
    ops.denoise && 'reduce noise',
    ops.low_light && 'brighten',
    ops.upscale && `enlarge ×${ops.upscale_factor}`,
    ops.face_restore && 'restore faces',
    ops.colorize && 'colorize',
  ].filter((x): x is string => !!x)
}

// Toggleable operations that a server can lack or have turned off, mapped to
// their /models key.
const GATED = {
  dejpeg: 'dejpeg',
  denoise: 'denoise',
  face_restore: 'face',
  colorize: 'colorize',
} as const
export type GatedOperation = keyof typeof GATED

// Oldest server release that ships each stage (for the "update" hint).
const MIN_SERVER: Partial<Record<GatedOperation, string>> = { dejpeg: 'v0.0.9' }

// Why `op` can't be used on this server, or null if it can. With no /models
// info (not yet loaded, or the call failed) everything is assumed available.
export function unavailableReason(
  models: ModelsInfo | null,
  op: GatedOperation,
): string | null {
  if (!models) return null
  const backend = models[GATED[op]]
  if (backend === undefined) {
    const min = MIN_SERVER[op]
    return min
      ? `Needs Forge server ${min} or newer`
      : 'Not supported by your Forge server'
  }
  if (backend === 'none') return 'Turned off on your Forge server'
  return null
}

// Switch off anything the server can't do, so the summary and the request
// match what will actually run.
export function withoutUnavailable(
  ops: ForgeOperations,
  models: ModelsInfo | null,
): ForgeOperations {
  const out = { ...ops }
  for (const op of Object.keys(GATED) as GatedOperation[]) {
    if (unavailableReason(models, op)) out[op] = false
  }
  return out
}

// Human-readable progress label for a job's `stage` (or status).
export function stageLabel(stage: string | null, ops: ForgeOperations): string {
  switch (stage) {
    case null:
    case 'queued':
      return 'Waiting in queue'
    case 'starting':
      return 'Starting'
    case 'dejpeg':
      return 'Cleaning up JPEG'
    case 'denoise':
      if (ops.low_light && !ops.denoise) return 'Brightening'
      return ops.low_light ? 'Brightening & reducing noise' : 'Reducing noise'
    case 'colorize':
      return 'Colorizing'
    case 'face_restore':
      return 'Restoring faces'
    case 'upscale':
      return ops.face_restore ? 'Enlarging & restoring faces' : 'Enlarging'
    case 'encoding':
      return 'Finishing up'
    default:
      return stage.charAt(0).toUpperCase() + stage.slice(1).replace(/_/g, ' ')
  }
}
