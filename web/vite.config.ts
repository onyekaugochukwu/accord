import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script',
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Accord',
        short_name: 'Accord',
        description: 'Self-hosted team chat and knowledge workspace',
        theme_color: '#3f0e40',
        background_color: '#3f0e40',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,mjs}'],
        // The PairPal editor (Monaco, ~4 MB) is cached the first time someone opens PairPal instead.
        globIgnores: ['**/ort/**', '**/*.wasm', '**/PairEditor-*', '**/editor.worker-*', '**/codicon-*'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/, /^\/socket\.io/],
        importScripts: ['push-sw.js'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        runtimeCaching: [
          {
            urlPattern: /\/assets\/(PairEditor-|editor\.worker-|codicon-)/,
            handler: 'CacheFirst',
            options: { cacheName: 'accord-pairpal', expiration: { maxEntries: 12, maxAgeSeconds: 60 * 24 * 60 * 60 } },
          },
          {
            urlPattern: /\/ort\/.*|\.wasm$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'accord-runtime',
              expiration: { maxEntries: 10, maxAgeSeconds: 30 * 24 * 60 * 60 },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: [
      // y-monaco imports Monaco by a path Monaco's package exports no longer map; point it at the same module.
      {
        find: /^monaco-editor\/esm\/vs\/editor\/editor\.api(\.js)?$/,
        replacement: fileURLToPath(new URL('../node_modules/monaco-editor/esm/vs/editor/editor.api.js', import.meta.url)),
      },
    ],
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/socket.io': { target: 'http://127.0.0.1:3000', ws: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
});
