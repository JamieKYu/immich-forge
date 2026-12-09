import { defineManifest } from '@crxjs/vite-plugin'

export type Browser = 'chrome' | 'firefox'

// The Forge server lives at a user-defined address, so its origin isn't known
// at build time. Rather than request broad host access up front, we declare it
// as OPTIONAL and request just the user's Forge origin at runtime (on the
// options page's "Save & test" gesture) via chrome.permissions.request — see lib/host-permissions.
const shared = {
  manifest_version: 3,
  name: 'Forge for Immich',
  version: '0.1.9',
  description: 'Forge low-quality Immich photos: denoise, upscale, face-restore, colorize.',
  optional_host_permissions: ['http://*/*', 'https://*/*'],
  // Server URL + token and default enhancements: set once, out of the panel.
  options_ui: {
    page: 'src/options/index.html',
    open_in_tab: true,
  },
  // Brand icon (extensions page / menus): the active, colored mark.
  icons: {
    16: 'icons/forge-active-16.png',
    32: 'icons/forge-active-32.png',
    48: 'icons/forge-active-48.png',
    128: 'icons/forge-active-128.png',
  },
  action: {
    default_title: 'Forge for Immich',
    // Resting toolbar state is the unlit (grey) icon; the background script
    // swaps to the active icon on photo pages.
    default_icon: {
      16: 'icons/forge-inactive-16.png',
      32: 'icons/forge-inactive-32.png',
      48: 'icons/forge-inactive-48.png',
    },
  },
}

// tabs/webNavigation: detect the asset id in the active tab's URL (incl. SPA
// navigation). activeAssetId is mirrored into storage.session for the panel.
const permissions = ['storage', 'tabs', 'activeTab', 'webNavigation']

const chrome = {
  ...shared,
  permissions: [...permissions, 'sidePanel'],
  background: {
    service_worker: 'src/background/service-worker.ts',
    type: 'module',
  },
  side_panel: {
    default_path: 'src/sidepanel/index.html',
  },
}

// Firefox has no side_panel API: the same page is a sidebar_action, opened
// from the toolbar button by the background script. Its background is an
// event page (background.scripts), not a service worker; crxjs converts the
// entry for us. The sidebar page isn't a manifest key crxjs knows, so
// vite.config.ts adds it as a build input.
const firefox = {
  ...shared,
  permissions,
  background: {
    scripts: ['src/background/service-worker.ts'],
  },
  sidebar_action: {
    default_panel: 'src/sidepanel/index.html',
    default_title: 'Forge for Immich',
    default_icon: {
      16: 'icons/forge-active-16.png',
      32: 'icons/forge-active-32.png',
      48: 'icons/forge-active-48.png',
    },
    open_at_install: false,
  },
  // Firefox's default MV3 policy for extension pages adds
  // upgrade-insecure-requests, which rewrites http:// requests to https://.
  // Forge servers are usually plain http on the LAN (http://192.168.x.x:8000),
  // so restate the default without it. Chrome's default never had it.
  content_security_policy: {
    extension_pages: "script-src 'self'",
  },
  browser_specific_settings: {
    gecko: {
      // Permanent: AMO ties the listing to this id.
      id: 'forge-for-immich@jamiekyu',
      // data_collection_permissions arrived in desktop 140 but Android 142,
      // and AMO's linter checks this minimum against both; 142 keeps it clean
      // (the add-on itself is desktop-only: Android has no sidebars).
      strict_min_version: '142.0',
      // Photos only go to the user's own Forge server, and feedback leaves
      // only when the user sends it (GitHub / email).
      data_collection_permissions: { required: ['none'] },
    },
  },
}

export function manifestFor(browser: Browser) {
  // sidebar_action isn't in crxjs's manifest type; the shape is checked by
  // `web-ext lint` (npm run lint:firefox) instead.
  return defineManifest((browser === 'firefox' ? firefox : chrome) as Parameters<
    typeof defineManifest
  >[0])
}
