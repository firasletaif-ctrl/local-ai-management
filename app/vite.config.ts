import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/**
 * Le frontend n'appelle jamais Ollama directement :
 * il appelle /api/*, et Vite relaie vers la passerelle locale (server.mjs).
 * Même origine côté navigateur → pas de CORS, pas de port Ollama exposé.
 */
const GATEWAY = process.env.GATEWAY_URL || 'http://127.0.0.1:8787'

export default defineConfig({
  plugins: [react()],
  // Autorise l'aperçu hébergé (proxy E2B) en plus de localhost.
  preview: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: ['.e2b.app', 'localhost', '127.0.0.1'],
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: ['.e2b.app', 'localhost', '127.0.0.1'],
    proxy: {
      '/api': {
        target: GATEWAY,
        changeOrigin: false,
        // Streaming : on ne bufferise pas la réponse SSE.
        configure(proxy) {
          proxy.on('proxyRes', (proxyRes) => {
            proxyRes.headers['cache-control'] = 'no-cache, no-transform'
          })
        },
      },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
})
