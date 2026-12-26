import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import { readFileSync } from 'fs'
import themeStripPlugin from './vite-plugin-theme-split'
import preloadDefaultViewPlugin from './vite-plugin-preload-default-view'
import sitemapLastmodPlugin from './vite-plugin-sitemap-lastmod'
import versionStampPlugin from './vite-plugin-version-stamp'
import legalPagesPlugin from './vite-plugin-legal-pages'

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'))

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // Every component is `<script setup>`, so Vue's Options API runtime is dead
    // weight in the bundle. `bundleFlagsRegression.test.ts` keeps both true.
    __VUE_OPTIONS_API__: 'false',
  },
  optimizeDeps: {
    esbuildOptions: {
      target: 'es2022',
    },
  },
  build: {
    target: 'es2022',
    sourcemap: !!process.env.SENTRY_AUTH_TOKEN,
    rollupOptions: {
      output: {
        manualChunks: {
          'vue-vendor': ['vue', 'pinia'],
          'supabase': ['@supabase/supabase-js'],
        },
      },
    },
  },
  server: {
    host: true,
  },
  plugins: [
    vue(),
    themeStripPlugin(),
    preloadDefaultViewPlugin(),
    sitemapLastmodPlugin(),
    versionStampPlugin(),
    legalPagesPlugin(),
    VitePWA({
      // Disable the service worker entirely for the native Capacitor build (#532).
      // WKWebView serves the web assets bundled in the .ipa and refreshes them via
      // `cap sync`, so a Workbox SW is redundant and can cause reload loops / stale
      // caches. `npm run cap:build` sets CAPACITOR_BUILD=true.
      disable: process.env.CAPACITOR_BUILD === 'true',
      // Not 'autoUpdate': that mode forces `skipWaiting` on, whatever `workbox`
      // says below, and adds a reload of its own. A new version waits for the
      // next launch instead of reloading the app mid-set (#1562).
      registerType: 'prompt',
      includeAssets: ['favicon.ico', 'apple-touch-icon.png'],
      // Off, or the plugin adds icon-512.png back past `globIgnores` below. The
      // glob already covers icon-192.png.
      includeManifestIcons: false,
      manifest: {
        // Explicit manifest id pins the PWA's install identity. Without it, Chromium
        // derives identity from start_url ('/'), so any future start_url change would
        // orphan existing installs and spawn a duplicate app. Pinning id to the current
        // derived value ('/') keeps identity stable regardless of start_url changes.
        id: '/',
        name: 'Logbook — Workout Tracker',
        short_name: 'Logbook',
        description: 'Free, offline-capable PWA workout tracker. Log sets, track estimated 1RM progress, visualize training history, and hit new PRs.',
        theme_color: '#0f0f0f',
        background_color: '#0f0f0f',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'portrait',
        start_url: '/',
        categories: ['health', 'fitness', 'sports'],
        shortcuts: [
          {
            name: 'Log Workout',
            short_name: 'Workouts',
            description: 'Jump to your workout tracker',
            url: '/?tab=workouts',
            icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'View Calendar',
            short_name: 'Calendar',
            description: 'See your training calendar',
            url: '/?tab=calendar',
            icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Track Weight',
            short_name: 'Weight',
            description: 'Log a bodyweight entry',
            url: '/?tab=weight',
            icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
        icons: [
          {
            src: 'icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
        launch_handler: {
          client_mode: 'navigate-existing',
        },
        screenshots: [
          {
            src: 'screenshot-mobile.png',
            sizes: '921x2000',
            type: 'image/png',
            form_factor: 'narrow',
            label: 'Log sets with PR targets and personal bests',
          },
          {
            src: 'screenshot-detail.png',
            sizes: '921x2000',
            type: 'image/png',
            form_factor: 'narrow',
            label: 'Track estimated 1RM progress over time',
          },
          {
            src: 'screenshot-calendar.png',
            sizes: '921x2000',
            type: 'image/png',
            form_factor: 'narrow',
            label: 'Calendar view with workout summaries and PRs',
          },
          {
            // Wide (landscape) preview so Chromium's richer install dialog (desktop
            // Chrome/Edge + some Android surfaces) renders the screenshot-carousel UI
            // instead of the minimal one-line prompt (#1064). Composited from the three
            // narrow screenshots by `npm run generate-wide-screenshot`.
            src: 'screenshot-wide.png',
            sizes: '1920x1080',
            type: 'image/png',
            form_factor: 'wide',
            label: 'Log sets, track 1RM progress, and review your training calendar',
          },
        ],
      },
      workbox: {
        // Classic scripts from public/ that the generated service worker runs first:
        //  - sw-notification-handler.js: the notificationclick handler for the rest-timer
        //    action buttons (LIFT-751). generateSW has no notification handling of its
        //    own, so without it the action buttons would render but do nothing.
        //  - sw-disable-navigation-preload.js: see `navigationPreload` below (LIFT-1512).
        importScripts: ['sw-notification-handler.js', 'sw-disable-navigation-preload.js'],
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        globIgnores: [
          'screenshot-*.png',
          'og-image.png',
          'icon-source.png',
          'og-preview.html',
          // 242 KB that only the OS reads, from the manifest, at install time.
          // Precached, every update downloads it again. Pages show icon-192.
          'icon-512.png',
          // iOS launch screens are loaded by Safari at cold launch via <link>
          // tags, not fetched by the app — precaching them only bloats the SW.
          'launch/*.png',
        ],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//],
        // Off (LIFT-1512). The navigateFallback route above answers every
        // navigation the app makes from the precache and never reads a preloaded
        // response, so a preload is a page request the worker throws away, made
        // at cold launch. Older builds turned it on, and the setting persists on
        // the registration; sw-disable-navigation-preload.js turns it off there.
        navigationPreload: false,
        // First visit only: lets the app work offline without a second load.
        clientsClaim: true,
        // The new worker waits until the app has closed (#1562). Until then the
        // old one keeps its precache, so screens not opened yet still load.
        skipWaiting: false,
        runtimeCaching: [
          {
            // Sets collection grows as new sets are logged — StaleWhileRevalidate
            // serves cached response instantly for offline/fast load while updating
            // the cache in the background so new sets from other devices appear next load
            urlPattern: /^https:\/\/.*\.supabase\.co\/rest\/v1\/sets\b/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'supabase-sets',
              expiration: {
                maxEntries: 500,
                maxAgeSeconds: 60 * 60 * 24 * 7, // 7 days
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // Exercises change infrequently (renames, tag edits) — NetworkFirst with generous capacity
            urlPattern: /^https:\/\/.*\.supabase\.co\/rest\/v1\/exercises\b/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-exercises',
              expiration: {
                maxEntries: 200,
                maxAgeSeconds: 60 * 60 * 12, // 12 hours
              },
              networkTimeoutSeconds: 3,
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // Bodyweight entries — moderate churn, NetworkFirst
            urlPattern: /^https:\/\/.*\.supabase\.co\/rest\/v1\/bodyweight_entries\b/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-bodyweight',
              expiration: {
                maxEntries: 200,
                maxAgeSeconds: 60 * 60 * 12, // 12 hours
              },
              networkTimeoutSeconds: 3,
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // Weekly goal and streak — small payload, short TTL
            urlPattern: /^https:\/\/.*\.supabase\.co\/rest\/v1\/(user_progression|xp_events|progression_snapshots)\b/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-progression',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 6, // 6 hours
              },
              networkTimeoutSeconds: 3,
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // Catch-all for any other Supabase REST endpoints
            urlPattern: /^https:\/\/.*\.supabase\.co\/rest\/v1\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-api',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24, // 24 hours
              },
              networkTimeoutSeconds: 3,
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/auth\/v1\/.*/i,
            handler: 'NetworkOnly',
            options: {
              cacheName: 'supabase-auth',
            },
          },
        ],
      },
    }),
    // Upload source maps to Sentry on production builds
    // Requires SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT env vars
    process.env.SENTRY_AUTH_TOKEN
      ? sentryVitePlugin({
          org: process.env.SENTRY_ORG,
          project: process.env.SENTRY_PROJECT,
          authToken: process.env.SENTRY_AUTH_TOKEN,
          sourcemaps: {
            filesToDeleteAfterUpload: ['./dist/**/*.map'],
          },
        })
      : null,
  ].filter(Boolean),
})
