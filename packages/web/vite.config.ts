import { defineConfig, type Plugin, type ViteDevServer, type PreviewServer } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// `API_URL=http://localhost:3010 npm run dev:web` talks to another server.
const API = process.env.API_URL || 'http://localhost:3000';

/**
 * /track/* is its own small page, track.html, for customers' phones. It must
 * not bring the app's service worker, which loads the whole back office ahead.
 */
function trackingPage(): Plugin {
  const serve = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use((req, _res, next) => {
      if (req.url?.startsWith('/track/')) req.url = '/track.html';
      next();
    });
  };
  return {
    name: 'homer-tracking-page',
    enforce: 'post',
    configureServer: serve,
    configurePreviewServer: serve,
    transformIndexHtml: {
      order: 'post',
      handler: (html, { path }) => (path.endsWith('/track.html')
        ? html.replace(/<script id="vite-plugin-pwa:[^>]*><\/script>|<link rel="manifest"[^>]*>/g, '') : html),
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Homer',
        short_name: 'Homer',
        description: 'Deliveries for small fleets',
        // Matches --bg / the meta theme-color that theme-init.js stamps for the
        // dark default. Installed PWAs get one static value, so it tracks the
        // product default rather than the user's chosen theme.
        theme_color: '#06090F',
        background_color: '#06090F',
        display: 'standalone',
        orientation: 'portrait',
        // Sends a driver on to /driver.
        start_url: '/dashboard',
        scope: '/',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        // The whole app is kept on the phone. Answers of the API never are: the
        // driver's day has its own store, which knows how old it is.
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        globIgnores: ['**/track*', '**/og-*.png'],
        navigateFallbackDenylist: [/^\/track/, /^\/demo/, /^\/api/, /^\/stripe/, /^\/health/],
      },
    }),
    trackingPage(),
  ],
  server: {
    port: 3001,
    proxy: {
      '/api': { target: API, changeOrigin: true },
      '/socket.io': { target: API, ws: true },
    },
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: ['index.html', 'track.html'],
      output: {
        // Zustand must live in its own chunk. Left to itself, Rollup inlines
        // it into whichever chunk reaches it first — often the entry — and the
        // lazily-loaded store chunks then import `create` back *from* the
        // entry. That is a circular chunk dependency: the store chunk
        // evaluates before the entry has finished defining `create`, and every
        // `create(...)` call at module scope throws "is not a function",
        // blanking the app in production only (dev is unbundled, so it never
        // reproduces there).
        manualChunks(id) {
          if (id.includes('node_modules/zustand')) return 'vendor-zustand';
        },
      },
    },
  },
});
