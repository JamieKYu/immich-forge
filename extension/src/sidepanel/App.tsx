import { useEffect, useState } from 'react'
import { type ConnectionResult, testConnection } from '../lib/connection'
import {
  recordAnalyzed,
  recordDiscarded,
  recordForged,
  recordSaved,
  shouldPrompt,
} from '../lib/feedback'
import { ForgeClient } from '../lib/forge-client'
import { ensureForgeAccess, hasForgeAccess } from '../lib/host-permissions'
import { suggestedOperations } from '../lib/operations'
import { loadSettings, onSettingsChanged, saveSettings } from '../lib/storage'
import type {
  ForgeOperations,
  ImmichAsset,
  JobInfo,
  Mode,
  ModelsInfo,
  Settings,
} from '../lib/types'
import { GearIcon } from '../ui/icons'
import { FeedbackBanner } from './FeedbackBanner'
import { useActiveAsset } from './useActiveAsset'
import { useAssetImage } from './useAssetImage'
import { type PhotoAnalysis, PhotoView } from './views/PhotoView'
import { ReviewView } from './views/ReviewView'

// Server setup lives on the extension's options page; the panel only links there.
// openOptionsPage() rejects ("Could not create an options page") when the
// running manifest has no options_ui, e.g. an unpacked build updated on disk
// without reloading the extension. Fall back to opening the page in a tab.
const OPTIONS_PATH = 'src/options/index.html'
function openOptions() {
  chrome.runtime.openOptionsPage().catch(() => {
    void chrome.tabs.create({ url: chrome.runtime.getURL(OPTIONS_PATH) })
  })
}

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null)
  // Whether we hold host access to the configured Forge origin (null = checking).
  const [access, setAccess] = useState<boolean | null>(null)
  const [connection, setConnection] = useState<ConnectionResult | null>(null)
  const [showFeedback, setShowFeedback] = useState(false)
  const assetId = useActiveAsset()

  // Count each forge; ask for feedback right after the one that meets the
  // usage criteria (and again on later forges until answered or dismissed).
  function onForged() {
    void recordForged().then((s) => {
      if (shouldPrompt(s)) setShowFeedback(true)
    })
  }

  useEffect(() => {
    loadSettings().then(setSettings)
    // Pick up saves from the options page while the panel is open.
    return onSettingsChanged(setSettings)
  }, [])

  const forgeUrl = settings?.forgeUrl ?? ''
  const forgeToken = settings?.forgeToken ?? ''

  useEffect(() => {
    if (!forgeUrl) return
    setAccess(null)
    hasForgeAccess(forgeUrl).then(setAccess)
  }, [forgeUrl])

  useEffect(() => {
    if (!forgeUrl || !access) return
    let live = true
    setConnection(null)
    testConnection(forgeUrl, forgeToken).then((r) => live && setConnection(r))
    return () => {
      live = false
    }
  }, [forgeUrl, forgeToken, access])

  if (!settings) return null

  const client = forgeUrl ? new ForgeClient(settings) : null
  const models = connection?.ok ? connection.models : null

  let body
  if (!client) {
    body = <Welcome />
  } else if (access === false) {
    body = <GrantAccess forgeUrl={forgeUrl} onGranted={() => setAccess(true)} />
  } else if (assetId === undefined || access === null) {
    body = <Message>Detecting current photo…</Message>
  } else if (assetId === null) {
    body = <Message>Open a photo in Immich to forge it.</Message>
  } else {
    // key by assetId so navigating to another photo resets the flow.
    body = (
      <PhotoForge
        key={assetId}
        client={client}
        assetId={assetId}
        defaults={settings.operations}
        mode={settings.mode}
        onSaveMode={(mode) => void saveSettings({ ...settings, mode })}
        models={models}
        onForged={onForged}
      />
    )
  }

  return (
    <div className="app">
      <header>
        <h1>Forge</h1>
        <span className="status">
          {client && access && <ConnectionStatus connection={connection} />}
          <button className="icon" aria-label="Settings" title="Settings" onClick={openOptions}>
            <GearIcon />
          </button>
        </span>
      </header>
      {client && access && connection && !connection.ok && (
        <div className="banner">
          <span>{connection.message}</span>
          {connection.kind === 'setup-required' ? (
            // The fix is on the server's own setup page, not in the extension.
            <button onClick={() => void chrome.tabs.create({ url: forgeUrl })}>
              Open server setup
            </button>
          ) : (
            <button onClick={openOptions}>Fix in settings</button>
          )}
        </div>
      )}
      {showFeedback && <FeedbackBanner onClose={() => setShowFeedback(false)} />}
      <main>{body}</main>
    </div>
  )
}

function ConnectionStatus({ connection }: { connection: ConnectionResult | null }) {
  if (!connection) return <span className="muted">…</span>
  const [cls, text] = !connection.ok
    ? connection.kind === 'unreachable'
      ? ['bad', 'server offline']
      : connection.kind === 'setup-required'
        ? ['warn', 'server not set up']
        : ['bad', 'not connected']
    : connection.immich
      ? ['ok', 'connected']
      : ['warn', 'Immich unreachable']
  return (
    <a className="status-link" onClick={openOptions} title="Connection settings">
      <span className={`dot ${cls}`}>●</span> {text}
    </a>
  )
}

function Message({ children }: { children: React.ReactNode }) {
  return (
    <div className="body">
      <p className="muted">{children}</p>
    </div>
  )
}

// First run: no server configured yet.
function Welcome() {
  return (
    <div className="body">
      <p>Welcome to Forge for Immich.</p>
      <p className="muted">
        Connect your Forge server once, then open any photo in Immich to enhance it.
      </p>
      <button className="primary" onClick={openOptions}>
        Set up Forge server
      </button>
    </div>
  )
}

// Shown when a Forge server is configured but the user hasn't granted host
// access to its origin yet (fresh install carried a saved URL, or access was
// revoked). One click re-requests it, scoped to just that origin.
function GrantAccess({ forgeUrl, onGranted }: { forgeUrl: string; onGranted: () => void }) {
  let origin = forgeUrl
  try {
    origin = new URL(forgeUrl).origin
  } catch {
    /* shown as typed */
  }
  async function grant() {
    if (await ensureForgeAccess(forgeUrl)) onGranted()
  }
  return (
    <div className="body">
      <p>Allow Forge to connect to your server?</p>
      <p className="muted">
        Forge needs permission to reach <code>{origin}</code>.
      </p>
      <button className="primary" onClick={grant}>
        Grant access
      </button>
    </div>
  )
}

// Photo screen → review flow for one asset. Remounts (resets) when assetId
// changes. Holds this photo's analysis, mode and one-off enhancement choices,
// so "Discard" from review comes back with them intact.
function PhotoForge({
  client,
  assetId,
  defaults,
  mode,
  onSaveMode,
  models,
  onForged,
}: {
  client: ForgeClient
  assetId: string
  defaults: ForgeOperations
  // The remembered mode; this photo opens in it.
  mode: Mode
  onSaveMode: (mode: Mode) => void
  models: ModelsInfo | null
  // A photo was submitted to the server (counts toward the feedback prompt).
  onForged: () => void
}) {
  const [asset, setAsset] = useState<ImmichAsset | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [job, setJob] = useState<{ info: JobInfo; operations: ForgeOperations } | null>(null)
  const [analysis, setAnalysis] = useState<PhotoAnalysis>({ state: 'loading' })
  const [photoMode, setPhotoMode] = useState<Mode>(mode)
  const [customOps, setCustomOps] = useState<ForgeOperations>(defaults)
  const [adjustedFromAuto, setAdjustedFromAuto] = useState(false)
  // Loaded once here and shared by the photo screen and the before/after view.
  const preview = useAssetImage(client, assetId)

  useEffect(() => {
    setError(null)
    client
      .asset(assetId)
      .then(setAsset)
      .catch((e: Error) => setError(e.message))
  }, [assetId])

  // Quality precheck + Auto suggestions, fetched once per photo. Best-effort:
  // a failure (or an older server) just means no warning and no Auto mode.
  useEffect(() => {
    let live = true
    client
      .analyze(assetId, defaults)
      .then((a) => {
        void recordAnalyzed()
        if (!live) return
        setAnalysis({
          state: 'done',
          lowQuality: a.low_quality,
          suggested: suggestedOperations(a),
          reasons: a.reasons ?? {},
        })
      })
      .catch(
        () => live && setAnalysis({ state: 'done', lowQuality: false, suggested: null, reasons: {} }),
      )
    return () => {
      live = false
    }
  }, [assetId])

  // Auto is offered while analyzing and when the server returned suggestions.
  const autoAvailable = analysis.state === 'loading' || analysis.suggested !== null
  const effectiveMode: Mode = photoMode === 'auto' && autoAvailable ? 'auto' : 'custom'
  const operations =
    effectiveMode === 'auto'
      ? analysis.state === 'done' ? analysis.suggested : null
      : customOps

  function changeOperations(next: ForgeOperations) {
    // Editing a suggestion makes this photo Custom (starting from the
    // suggestions); the remembered mode is unchanged.
    if (effectiveMode === 'auto') {
      setPhotoMode('custom')
      setAdjustedFromAuto(true)
    }
    setCustomOps(next)
  }

  function changeMode(next: Mode) {
    setPhotoMode(next)
    setAdjustedFromAuto(false)
    if (next === 'custom') setCustomOps(defaults)
    onSaveMode(next) // remembered for the next photo
  }

  // Fall back to a minimal asset shell if metadata hasn't loaded yet; the id is
  // all the server needs to forge.
  const subject: ImmichAsset = asset ?? { id: assetId, originalFileName: 'photo', type: 'IMAGE' }

  if (error) {
    return (
      <div className="body">
        <p className="error">Couldn't load this asset from the Forge server.</p>
        <p className="muted" style={{ wordBreak: 'break-word' }}>
          asset {assetId}
          <br />
          {error}
        </p>
        <p className="muted">
          Check the Forge server's <code>IMMICH_BASE_URL</code> / <code>IMMICH_API_KEY</code>,
          and that the asset belongs to that API key's user.
        </p>
      </div>
    )
  }

  if (job) {
    return (
      <ReviewView
        client={client}
        initialJob={job.info}
        operations={job.operations}
        before={preview}
        onBack={() => setJob(null)}
        onDiscarded={() => void recordDiscarded()}
        onSaved={() => void recordSaved()}
      />
    )
  }

  return (
    <PhotoView
      client={client}
      asset={subject}
      preview={preview}
      models={models}
      analysis={analysis}
      mode={effectiveMode}
      autoAvailable={autoAvailable}
      adjustedFromAuto={adjustedFromAuto}
      operations={operations}
      onOperationsChange={changeOperations}
      onModeChange={changeMode}
      onSubmitted={(info, ops) => {
        onForged()
        setJob({ info, operations: ops })
      }}
    />
  )
}
