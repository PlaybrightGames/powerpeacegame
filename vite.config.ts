/// <reference types="vitest/config" />
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  // GitHub Pages serves a project site at https://<owner>.github.io/<repo>/, so this
  // MUST match the repository name — every asset URL is built from it. A mismatch
  // deploys a page that loads nothing: blank screen, 404s for every script and .glb.
  base: '/powerpeacegame/',
  test: {
    // jsdom gives React components a fake DOM to render into (for component tests).
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
    // Dummy Supabase env so modules that read it (e.g. supabaseClient.ts, which throws
    // when unset) don't blow up during tests. Real network calls are mocked per-test.
    env: {
      VITE_SUPABASE_URL: 'http://localhost:54321',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
    },
  },
})