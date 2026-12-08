import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { crx } from '@crxjs/vite-plugin'
import { type Browser, manifestFor } from './manifest.config'

// One build per browser, picked by the Vite mode: `vite build` (Chrome) or
// `vite build --mode firefox`. Each lands in its own dist/<browser>/ with its
// own manifest; __BROWSER__ lets the code branch where the two differ.
export default defineConfig(({ mode }) => {
  const browser: Browser = mode === 'firefox' ? 'firefox' : 'chrome'
  return {
    plugins: [react(), crx({ manifest: manifestFor(browser), browser })],
    define: {
      __BROWSER__: JSON.stringify(browser),
    },
    build: {
      outDir: `dist/${browser}`,
      emptyOutDir: true,
      target: 'esnext',
      // crxjs only bundles the HTML pages of manifest keys it knows, which
      // doesn't include Firefox's sidebar_action.
      rollupOptions:
        browser === 'firefox' ? { input: { sidebar: 'src/sidepanel/index.html' } } : undefined,
    },
  }
})
