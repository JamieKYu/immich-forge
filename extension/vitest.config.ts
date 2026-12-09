import { defineConfig } from 'vitest/config'

// Standalone Vitest config — deliberately NOT the Vite build config, which wires
// in the crx() plugin (it builds the whole extension and needs a manifest).
// Tests only exercise the pure lib/ modules, so a plain jsdom environment is all
// they need.
export default defineConfig({
  // Tests run as the Chrome build; browser.test.ts covers both browsers' values.
  define: { __BROWSER__: JSON.stringify('chrome') },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./test/setup.ts'],
    include: ['src/**/*.test.ts'],
  },
})
