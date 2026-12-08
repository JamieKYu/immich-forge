import { useEffect, useState } from 'react'
import {
  completePrompt,
  currentDiagnostics,
  githubIssueUrl,
  mailtoUrl,
  MAX_FEEDBACK_LENGTH,
  snoozePrompt,
} from '../lib/feedback'
import { BROWSER } from '../lib/browser'
import { CloseIcon, ExternalIcon } from '../ui/icons'

type Step = 'pulse' | 'rate' | 'form' | 'thanks'

// How long the thank-you note stays before the card closes itself.
const THANKS_MS = 4000

// Two-step feedback prompt, shown as a card under the header once usage
// criteria are met (see lib/feedback). Any answer or ✕ starts the 90-day
// cooldown; going to the store ends prompting for good.
//
// Layout follows the rest of the panel: a title, optional muted copy, and
// label-sized buttons right-aligned with the primary action rightmost.
export function FeedbackBanner({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<Step>('pulse')
  const [text, setText] = useState('')

  useEffect(() => {
    if (step !== 'thanks') return
    const t = setTimeout(onClose, THANKS_MS)
    return () => clearTimeout(t)
  }, [step])

  function dismiss() {
    void snoozePrompt()
    onClose()
  }

  function answer(next: Step) {
    // Answered the pulse: even if the panel closes now, don't re-ask on the
    // next forge.
    void snoozePrompt()
    setStep(next)
  }

  function sent() {
    void snoozePrompt()
    setStep('thanks')
  }

  const diag = currentDiagnostics()
  const hasText = text.trim().length > 0

  return (
    <section className="feedback" aria-label="Feedback">
      <button className="icon feedback-close" aria-label="Dismiss" title="Dismiss" onClick={dismiss}>
        <CloseIcon />
      </button>

      {step === 'pulse' && (
        <>
          <p className="feedback-title">Enjoying Forge for Immich?</p>
          <div className="feedback-actions">
            <button onClick={() => answer('form')}>Needs work</button>
            <button className="primary" onClick={() => answer('rate')}>
              Yes, it's great!
            </button>
          </div>
        </>
      )}

      {step === 'rate' && (
        <>
          <p className="feedback-title">Awesome!</p>
          <p className="feedback-copy">
            As an independent developer, a rating on {BROWSER.storeName} goes a long way in
            helping other Immich users discover the tool.
          </p>
          <div className="feedback-actions">
            <a
              className="button primary"
              href={BROWSER.storeReviewsUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => {
                void completePrompt()
                onClose()
              }}
            >
              Rate on {BROWSER.storeName} <ExternalIcon />
            </a>
          </div>
        </>
      )}

      {step === 'form' && (
        <>
          <label className="feedback-title" htmlFor="feedback-text">
            Sorry to hear that. What could be better?
          </label>
          <textarea
            id="feedback-text"
            rows={4}
            maxLength={MAX_FEEDBACK_LENGTH}
            placeholder="Tell us what didn't work or what you'd like to see…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoFocus
          />
          <div className="feedback-actions">
            <a
              className="button"
              aria-disabled={!hasText}
              href={hasText ? mailtoUrl(text, diag) : undefined}
              target="_blank"
              rel="noreferrer"
              onClick={() => hasText && sent()}
            >
              Send via Email <ExternalIcon />
            </a>
            <a
              className="button primary"
              aria-disabled={!hasText}
              href={hasText ? githubIssueUrl(text, diag) : undefined}
              target="_blank"
              rel="noreferrer"
              onClick={() => hasText && sent()}
            >
              Submit on GitHub <ExternalIcon />
            </a>
          </div>
        </>
      )}

      {step === 'thanks' && (
        <>
          <p className="feedback-title">Thanks for your feedback!</p>
          <p className="feedback-copy">It really helps make Forge better.</p>
        </>
      )}
    </section>
  )
}
