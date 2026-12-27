import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // No <link rel="modulepreload"> for lazy imports. WebKit remembers a failed one until the tab is
    // closed, reload included, so a part that missed its signal once could never load there.
    modulePreload: {
      resolveDependencies: (_file, deps, { hostType }) =>
        (hostType === 'js' ? deps.filter((dep) => !dep.endsWith('.js')) : deps),
    },
    rollupOptions: {
      output: {
        // Stable vendor chunks: cached across deploys, so repeat opens only
        // re-fetch the (small, frequently-changing) app chunk.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          data: ['@supabase/supabase-js', 'zod'],
        },
      },
    },
  },
})
