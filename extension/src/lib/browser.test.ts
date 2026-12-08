import { describe, expect, it } from 'vitest'
import { BROWSER, browserInfo } from './browser'

describe('browserInfo', () => {
  it('points each build at its own add-on store', () => {
    expect(browserInfo('chrome')).toMatchObject({ name: 'Chrome', storeName: 'Chrome Web Store' })
    expect(browserInfo('chrome').storeReviewsUrl).toMatch(/^https:\/\/chromewebstore\.google\.com\//)
    expect(browserInfo('firefox')).toMatchObject({ name: 'Firefox', storeName: 'Firefox Add-ons' })
    expect(browserInfo('firefox').storeReviewsUrl).toMatch(/^https:\/\/addons\.mozilla\.org\//)
  })

  it('uses the build-time browser', () => {
    expect(BROWSER).toEqual(browserInfo('chrome'))
  })
})
