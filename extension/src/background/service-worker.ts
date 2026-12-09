// Light up the toolbar icon when the active tab is viewing an Immich photo, and
// publish that asset id for the side panel to pick up. Runs as Chrome's service
// worker and as Firefox's background event page (same code).
//
// - Per-tab action state: enabled + green badge on a photo page, disabled (grey,
//   inert) otherwise. A disabled action won't open the side panel on click, so
//   the affordance matches "you can forge this".
// - Active asset is mirrored into chrome.storage.session so the panel can read
//   it on open and react to changes (including SPA navigation between photos).

import { parseAssetId } from '../lib/immich-url'

// Clicking the toolbar button opens the panel. Chrome does that itself once
// told to; Firefox has no side panel API, so its sidebar_action is toggled
// from the click. toggle() must run straight from the click handler (no await
// before it), or Firefox rejects it as not user-initiated.
if (__BROWSER__ === 'firefox') {
  chrome.action.onClicked.addListener(() => {
    browser.sidebarAction.toggle().catch((err) => console.error('sidebar toggle', err))
  })
} else {
  chrome.runtime.onInstalled.addListener(() => {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((err) => console.error('sidePanel behavior', err))
  })
}

// Per-state icon paths (relative to the extension root; copied from public/).
const iconSet = (state: 'active' | 'inactive') => ({
  16: `icons/forge-${state}-16.png`,
  32: `icons/forge-${state}-32.png`,
  48: `icons/forge-${state}-48.png`,
})

// Callback form, reading lastError ourselves: setIcon reports a closed tab
// ("No tab with id") as an *unchecked* runtime.lastError even when the promise
// form is awaited inside try/catch. Tabs can vanish between the event and the
// update (closed, or a prerendered tab that was never shown); that's harmless.
function quietly(call: (done: () => void) => void): Promise<void> {
  return new Promise((resolve) =>
    call(() => {
      void chrome.runtime.lastError
      resolve()
    }),
  )
}

async function applyIcon(tabId: number, assetId: string | null) {
  // The lit (colored) icon means "you can forge this photo"; the unlit (grey)
  // icon means there's nothing to forge here. The action stays enabled in both
  // states so a click always opens the panel (which guides you when unlit).
  await quietly((done) =>
    chrome.action.setIcon({ tabId, path: iconSet(assetId ? 'active' : 'inactive') }, done),
  )
  await quietly((done) =>
    chrome.action.setTitle({ tabId, title: assetId ? 'Forge this photo' : 'Forge for Immich' }, done),
  )
}

async function publishActive(assetId: string | null) {
  await chrome.storage.session.set({ activeAssetId: assetId })
}

async function handleTab(tabId: number, url: string | undefined, isActive: boolean) {
  const assetId = parseAssetId(url)
  await applyIcon(tabId, assetId)
  if (isActive) await publishActive(assetId)
}

// Full loads + same-document URL changes.
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === 'complete' || info.url) {
    void handleTab(tabId, tab.url, tab.active)
  }
})

// Switching tabs.
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId)
    await handleTab(tabId, tab.url, true)
  } catch {
    /* tab gone */
  }
})

// Immich is a client-routed SPA — navigating between photos uses history
// pushState and does NOT fire onUpdated reliably. Catch it here.
chrome.webNavigation.onHistoryStateUpdated.addListener((d) => {
  if (d.frameId !== 0) return
  chrome.tabs
    .get(d.tabId)
    .then((tab) => handleTab(d.tabId, d.url, tab.active))
    .catch(() => {
      /* tab gone (or a prerendered tab) */
    })
})

// Switching windows.
chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId })
    if (tab?.id != null) await handleTab(tab.id, tab.url, true)
  } catch {
    /* window gone */
  }
})
