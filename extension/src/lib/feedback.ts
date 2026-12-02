// Usage tracking for the "Enjoying Forge?" feedback prompt. The prompt only
// appears for users who've clearly gotten value from the extension: enough
// forged photos, spread over several days, and not asked recently. Everything
// stays in chrome.storage.local; nothing is sent anywhere unless the user
// clicks through to the Chrome Web Store, GitHub, or their email client.

export const FEEDBACK_KEY = 'forgeFeedback'

export const MIN_FORGED = 25
export const MIN_ACTIVE_DAYS = 3
export const COOLDOWN_MS = 90 * 24 * 60 * 60 * 1000

export const STORE_REVIEWS_URL =
  'https://chromewebstore.google.com/detail/ceaoooljelkcaagcljambkdldadpblgc/reviews'
const GITHUB_NEW_ISSUE_URL = 'https://github.com/JamieKYu/immich-forge/issues/new'
const FEEDBACK_EMAIL = 'jamiekyu@gmail.com'

// Keeps the GitHub URL and mailto link well under practical length limits.
export const MAX_FEEDBACK_LENGTH = 1500

export interface FeedbackState {
  // Photos opened in the panel and analyzed for Auto suggestions.
  imagesAnalyzed: number
  // Photos sent to the server to forge (what the prompt threshold counts).
  imagesForged: number
  // Forged results thrown away with Discard.
  imagesDiscarded: number
  // Forged results saved back to Immich.
  imagesSaved: number
  // Distinct local calendar days with at least one forge.
  activeDays: number
  // Local YYYY-MM-DD of the most recent forge; dedupes activeDays.
  lastActiveDay: string | null
  // When the prompt was last dismissed or answered (ms epoch).
  lastPromptDate: number | null
  // 'completed' once the user went to rate us: never ask again.
  status: 'pending' | 'completed'
}

const DEFAULTS: FeedbackState = {
  imagesAnalyzed: 0,
  imagesForged: 0,
  imagesDiscarded: 0,
  imagesSaved: 0,
  activeDays: 0,
  lastActiveDay: null,
  lastPromptDate: null,
  status: 'pending',
}

export async function loadFeedbackState(): Promise<FeedbackState> {
  const out = await chrome.storage.local.get(FEEDBACK_KEY)
  return { ...DEFAULTS, ...(out[FEEDBACK_KEY] as Partial<FeedbackState> | undefined) }
}

// Read-modify-write, chained so overlapping updates (e.g. analyze finishing
// as a forge is recorded) don't overwrite each other's counts.
let queue: Promise<unknown> = Promise.resolve()
function update(patch: (s: FeedbackState) => Partial<FeedbackState>): Promise<FeedbackState> {
  const run = queue.then(async () => {
    const current = await loadFeedbackState()
    const next = { ...current, ...patch(current) }
    await chrome.storage.local.set({ [FEEDBACK_KEY]: next })
    return next
  })
  queue = run.catch(() => {})
  return run
}

function localDay(now: Date): string {
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${m}-${d}`
}

// A photo was analyzed for suggestions.
export function recordAnalyzed(): Promise<FeedbackState> {
  return update((s) => ({ imagesAnalyzed: s.imagesAnalyzed + 1 }))
}

// A photo was sent to the server to forge. This is the "successful action"
// behind the image and active-day thresholds.
export function recordForged(now = new Date()): Promise<FeedbackState> {
  const day = localDay(now)
  return update((s) => ({
    imagesForged: s.imagesForged + 1,
    activeDays: s.lastActiveDay === day ? s.activeDays : s.activeDays + 1,
    lastActiveDay: day,
  }))
}

// A forged result was discarded.
export function recordDiscarded(): Promise<FeedbackState> {
  return update((s) => ({ imagesDiscarded: s.imagesDiscarded + 1 }))
}

// A forged result was saved back to Immich.
export function recordSaved(): Promise<FeedbackState> {
  return update((s) => ({ imagesSaved: s.imagesSaved + 1 }))
}

export function shouldPrompt(s: FeedbackState, now = Date.now()): boolean {
  return (
    s.imagesForged >= MIN_FORGED &&
    s.activeDays >= MIN_ACTIVE_DAYS &&
    s.status !== 'completed' &&
    (s.lastPromptDate === null || now - s.lastPromptDate >= COOLDOWN_MS)
  )
}

// Dismissed or answered: start the 90-day cooldown.
export function snoozePrompt(now = Date.now()): Promise<FeedbackState> {
  return update(() => ({ lastPromptDate: now }))
}

// Went to rate on the Chrome Web Store: never prompt again.
export function completePrompt(now = Date.now()): Promise<FeedbackState> {
  return update(() => ({ status: 'completed', lastPromptDate: now }))
}

export interface Diagnostics {
  extensionVersion: string
  userAgent: string
}

export function currentDiagnostics(): Diagnostics {
  return {
    extensionVersion: chrome.runtime.getManifest().version,
    userAgent: navigator.userAgent,
  }
}

// The same title/body for GitHub and email. Deliberately leaves out the Forge
// server URL and anything about the user's library.
export function feedbackMessage(feedback: string, diag: Diagnostics): { title: string; body: string } {
  const text = feedback.trim().slice(0, MAX_FEEDBACK_LENGTH)
  const firstLine = text.split('\n')[0]
  const summary = firstLine.length > 60 ? `${firstLine.slice(0, 57)}…` : firstLine
  return {
    title: `Feedback: ${summary}`,
    body: [
      text,
      '',
      '---',
      `Extension version: ${diag.extensionVersion}`,
      `Browser: ${diag.userAgent}`,
    ].join('\n'),
  }
}

export function githubIssueUrl(feedback: string, diag: Diagnostics): string {
  const { title, body } = feedbackMessage(feedback, diag)
  const params = new URLSearchParams({ title, body })
  return `${GITHUB_NEW_ISSUE_URL}?${params}`
}

export function mailtoUrl(feedback: string, diag: Diagnostics): string {
  const { title, body } = feedbackMessage(feedback, diag)
  // mailto wants %20 for spaces, not URLSearchParams' "+".
  return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`
}
