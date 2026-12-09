// What differs between the Chrome and Firefox builds, as plain data. The
// build's own values come from the compile-time __BROWSER__ constant.

export type Browser = 'chrome' | 'firefox'

export interface BrowserInfo {
  // Shown in UI copy, e.g. "Firefox hasn't been allowed to connect...".
  name: string
  storeName: string
  storeReviewsUrl: string
}

export function browserInfo(browser: Browser): BrowserInfo {
  return browser === 'firefox'
    ? {
        name: 'Firefox',
        storeName: 'Firefox Add-ons',
        // Must match the slug chosen for the AMO listing.
        storeReviewsUrl: 'https://addons.mozilla.org/firefox/addon/forge-for-immich/reviews/',
      }
    : {
        name: 'Chrome',
        storeName: 'Chrome Web Store',
        storeReviewsUrl:
          'https://chromewebstore.google.com/detail/ceaoooljelkcaagcljambkdldadpblgc/reviews',
      }
}

export const BROWSER = browserInfo(__BROWSER__)
