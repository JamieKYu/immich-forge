import { describe, expect, it, vi } from 'vitest'
import {
  COOLDOWN_MS,
  type FeedbackState,
  completePrompt,
  githubIssueUrl,
  mailtoUrl,
  recordAnalyzed,
  recordDiscarded,
  recordForged,
  recordSaved,
  shouldPrompt,
  snoozePrompt,
} from './feedback'

const eligible: FeedbackState = {
  imagesAnalyzed: 40,
  imagesForged: 25,
  imagesDiscarded: 5,
  imagesSaved: 20,
  activeDays: 3,
  lastActiveDay: '2026-11-29',
  lastPromptDate: null,
  status: 'pending',
}

function stored(state: Partial<FeedbackState> | undefined) {
  vi.mocked(chrome.storage.local.get).mockResolvedValue(state ? { forgeFeedback: state } : {})
}

describe('recordForged', () => {
  it('starts counting from a fresh install', async () => {
    stored(undefined)
    const s = await recordForged(new Date(2026, 10, 29, 10))
    expect(s).toMatchObject({ imagesForged: 1, activeDays: 1, lastActiveDay: '2026-11-29' })
    expect(chrome.storage.local.set).toHaveBeenCalledWith({ forgeFeedback: s })
  })

  it('counts a day once however many forges happen on it', async () => {
    stored({ imagesForged: 4, activeDays: 2, lastActiveDay: '2026-11-29' })
    const s = await recordForged(new Date(2026, 10, 29, 23, 59))
    expect(s).toMatchObject({ imagesForged: 5, activeDays: 2 })
  })

  it('adds an active day on a new local calendar day', async () => {
    stored({ imagesForged: 4, activeDays: 2, lastActiveDay: '2026-11-29' })
    const s = await recordForged(new Date(2026, 10, 30, 0, 1))
    expect(s).toMatchObject({ imagesForged: 5, activeDays: 3, lastActiveDay: '2026-11-30' })
  })

  it('keeps prompt status across forges', async () => {
    stored({ ...eligible, status: 'completed' })
    expect((await recordForged()).status).toBe('completed')
  })
})

describe('other counters', () => {
  it('each bumps only its own count, not active days', async () => {
    stored({ ...eligible, lastActiveDay: '2026-01-01' })
    expect(await recordAnalyzed()).toEqual({ ...eligible, lastActiveDay: '2026-01-01', imagesAnalyzed: 41 })
    expect(await recordDiscarded()).toEqual({ ...eligible, lastActiveDay: '2026-01-01', imagesDiscarded: 6 })
    expect(await recordSaved()).toEqual({ ...eligible, lastActiveDay: '2026-01-01', imagesSaved: 21 })
  })

  it("doesn't lose counts when updates overlap", async () => {
    // Fake storage that actually persists, so lost updates would show.
    let data: Record<string, unknown> = {}
    vi.mocked(chrome.storage.local.get).mockImplementation(async () => ({ ...data }))
    vi.mocked(chrome.storage.local.set).mockImplementation(async (items) => {
      data = { ...data, ...items }
    })
    await Promise.all([recordAnalyzed(), recordForged(), recordSaved(), recordAnalyzed()])
    expect(data.forgeFeedback).toMatchObject({ imagesAnalyzed: 2, imagesForged: 1, imagesSaved: 1 })
  })
})

describe('shouldPrompt', () => {
  const now = Date.UTC(2026, 10, 29)

  it('prompts once all criteria are met', () => {
    expect(shouldPrompt(eligible, now)).toBe(true)
  })

  it('waits for enough forged photos', () => {
    expect(shouldPrompt({ ...eligible, imagesForged: 24 }, now)).toBe(false)
  })

  it('counts forges, not saves or analyses', () => {
    const s = { ...eligible, imagesForged: 24, imagesSaved: 100, imagesAnalyzed: 100 }
    expect(shouldPrompt(s, now)).toBe(false)
  })

  it('waits for enough active days', () => {
    expect(shouldPrompt({ ...eligible, imagesForged: 500, activeDays: 2 }, now)).toBe(false)
  })

  it('never prompts after the user went to rate', () => {
    expect(shouldPrompt({ ...eligible, status: 'completed' }, now)).toBe(false)
  })

  it('respects the 90-day cooldown', () => {
    expect(shouldPrompt({ ...eligible, lastPromptDate: now - COOLDOWN_MS + 1 }, now)).toBe(false)
    expect(shouldPrompt({ ...eligible, lastPromptDate: now - COOLDOWN_MS }, now)).toBe(true)
  })
})

describe('snooze / complete', () => {
  it('snoozing records the prompt date and keeps counters', async () => {
    stored(eligible)
    const s = await snoozePrompt(1234)
    expect(s).toEqual({ ...eligible, lastPromptDate: 1234 })
  })

  it('completing stops prompting for good', async () => {
    stored(eligible)
    const s = await completePrompt(1234)
    expect(s.status).toBe('completed')
    expect(shouldPrompt(s, 1234 + 10 * COOLDOWN_MS)).toBe(false)
  })
})

describe('feedback links', () => {
  const diag = { extensionVersion: '0.1.7', userAgent: 'Mozilla/5.0 Chrome/142.0.0.0' }

  it('pre-fills a GitHub issue with the feedback and diagnostics', () => {
    const url = new URL(githubIssueUrl('Upscale is slow\nmore detail', diag))
    expect(url.origin + url.pathname).toBe('https://github.com/JamieKYu/immich-forge/issues/new')
    expect(url.searchParams.get('title')).toBe('Feedback: Upscale is slow')
    const body = url.searchParams.get('body')!
    expect(body).toContain('Upscale is slow\nmore detail')
    expect(body).toContain('Extension version: 0.1.7')
    expect(body).toContain('Browser: Mozilla/5.0 Chrome/142.0.0.0')
  })

  it('builds a mailto with the same text, spaces as %20', () => {
    const url = mailtoUrl('Upscale is slow', diag)
    expect(url.startsWith('mailto:jamiekyu@gmail.com?subject=Feedback%3A%20Upscale%20is%20slow&body=')).toBe(true)
    expect(url).not.toContain('+')
    const body = decodeURIComponent(url.split('&body=')[1])
    expect(body).toContain('Extension version: 0.1.7')
  })

  it('shortens a long first line in the title', () => {
    const title = new URL(githubIssueUrl('x'.repeat(100), diag)).searchParams.get('title')!
    expect(title.length).toBeLessThanOrEqual('Feedback: '.length + 58)
    expect(title.endsWith('…')).toBe(true)
  })
})
