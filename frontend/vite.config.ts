import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// The family UI library is served raw (optimizeDeps.exclude, per family
// dev-link flow) — but its dependencies must be pre-bundled, or any CJS
// package in its tree (markdown-it via tiptap-markdown, katex, the
// use-sync-external-store shim via @tiptap/react, …) reaches the browser
// as raw CommonJS and crashes with "doesn't provide an export named".
const excludedLib = '@neuronection/assistant-ui'
const libPkgPath = new URL(`./node_modules/${excludedLib}/package.json`, import.meta.url)
// Subpath-only packages (e.g. "@tiptap/pm" exposes only "./state" & co)
// cannot be include entries — vite fails to resolve their root. They are
// still covered: their subpaths bundle inside the depending chunks.
// Resolve each dep from pnpm's hoisted store (`node_modules/.pnpm/node_modules`
// holds every transitive dep of the workspace) — a dep that can't be
// resolved at all cannot be pre-bundled and is skipped. Resolve the bare
// name (not `name/package.json`) because some exports maps (e.g.
// @tiptap/react) don't expose the package.json subpath.
const pnpmHoistRequire = createRequire(
  new URL('./node_modules/.pnpm/node_modules/index.js', import.meta.url),
)
const libDeps = existsSync(libPkgPath)
  ? Object.keys(JSON.parse(readFileSync(libPkgPath, 'utf8')).dependencies ?? {}).filter((name) => {
      try {
        pnpmHoistRequire.resolve(name)
        return true
      } catch {
        return false
      }
    })
  : []

// Dev-only CSP. The production policy — identical to the API's
// (backend/app/core/csp.py) — ships in public/serve.json, which the frontend
// image's `serve` runtime applies. Dev differs only where HMR needs it:
// @vitejs/plugin-react injects an inline refresh preamble (script-src
// 'unsafe-inline') and the HMR client opens a WebSocket back to the dev
// server (connect-src ws: wss:). Never widen these in production.
const devCsp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ')

const securityHeaders = {
  'Content-Security-Policy': devCsp,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
}

export default defineConfig({
  optimizeDeps: {
    exclude: [excludedLib],
    include: [
      ...libDeps,
      'use-sync-external-store',
      'use-sync-external-store/shim',
      'use-sync-external-store/shim/with-selector',
      '@tiptap/react',
      'tiptap-markdown',
      'zustand/vanilla',
      'zustand/traditional',
      'zustand/shallow',
    ],
  },
  plugins: [
    tailwindcss(),
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectManifest: {
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'icon.svg'],
      devOptions: {
        enabled: true,
        type: 'module'
      },
      manifest: {
        name: 'Health Assistant - Universal Health Data Platform',
        short_name: 'Health Assistant',
        description: 'Self-hosted, privacy-first web application for centralizing health and wellness data.',
        theme_color: '#3b82f6',
        background_color: '#ffffff',
        display: 'standalone',
        icons: [
          {
            src: 'pwa-192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: 'pwa-192-maskable.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: 'pwa-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ],
        shortcuts: [
          {
            name: 'New Examination',
            url: '/examinations/upload',
            icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }]
          },
          {
            name: 'Upload Result',
            url: '/documents/upload',
            icons: [{ src: 'pwa-192.png', sizes: '192x192', type: 'image/png' }]
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        runtimeCaching: [
          {
            // Match same-origin /api/v1 calls so the runtime cache works
            // regardless of where the app is deployed.
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && url.pathname.startsWith('/api/v1/auth/me'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'auth-cache',
              expiration: {
                maxEntries: 1,
                maxAgeSeconds: 60 * 60 * 24 // 24 hours
              }
            }
          },
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && url.pathname.startsWith('/api/v1/biomarkers'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'biomarker-cache',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24 * 7 // 1 week
              }
            }
          },
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              /^\/api\/v1\/patients\/[^/]+\/examinations/.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'patient-data-cache',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 // 24 hours
              }
            }
          }
        ]
      }
    })
  ],
  server: {
    port: 3000,
    headers: securityHeaders,
    proxy: {
      '/api': {
        target: process.env.VITE_BACKEND_URL || 'http://localhost:8000',
        changeOrigin: true,
        ws: true,
      },
      '/ws': {
        target: process.env.VITE_BACKEND_URL || 'http://localhost:8000',
        ws: true,
        changeOrigin: true,
      }
    }
  },
  preview: {
    port: 3000,
    allowedHosts: true
  }
})
