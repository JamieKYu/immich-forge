// Set per build by vite.config.ts (`define`); 'chrome' under Vitest.
declare const __BROWSER__: 'chrome' | 'firefox'

// Firefox-only API used by the background script (@types/chrome lacks it).
declare const browser: {
  sidebarAction: { toggle(): Promise<void> }
}
