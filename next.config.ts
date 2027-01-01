import type { NextConfig } from "next";
import { withSentryConfig } from '@sentry/nextjs';
import withPWA from 'next-pwa';

const nextConfig: NextConfig = {
  images: {
    // COST: every <Image> in the app already loads its file as it is. This also turns /_next/image off, where
    // anyone could have thousands of sprites converted in every size, quality and format at our expense.
    unoptimized: true,
  },

  // Server code reads the species, forms and format files only.
  outputFileTracingExcludes: { '/**': ['./public/data/prep_*.json'] },

  // Chunking is left to Next's defaults: a hand-rolled `vendor` cacheGroup
  // (chunks: 'all', fixed name) put every node_modules package, including
  // lazily imported ones, into one ~475 KB chunk loaded on every route.
  webpack: (config, { isServer }) => {
    if (!isServer) {
      // Only Clerk's provider for the Pages Router imports this, which the App Router never renders: 20 KB on every page.
      config.resolve.alias['next/router$'] = false
      // Bundle analyzer (only when ANALYZE=true)
      if (process.env.ANALYZE === 'true') {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { BundleAnalyzerPlugin } = require('webpack-bundle-analyzer')
        config.plugins.push(
          new BundleAnalyzerPlugin({
            analyzerMode: 'static',
            openAnalyzer: false,
            reportFilename: isServer ? '../analyze/server.html' : './analyze/client.html',
          })
        )
      }
    }
    return config
  },

  // Enable compression
  compress: true,

  // Experimental features for performance
  experimental: {
    optimizePackageImports: ['@supabase/supabase-js', 'lucide-react', '@radix-ui/react-icons'],
  },

  // Security headers
  async headers() {
    // Baseline CSP applied at the next.config layer as a defense-in-depth fallback.
    // The per-request CSP set by src/middleware.ts (with a nonce on script-src)
    // overrides this on routes the middleware matches. This baseline guarantees
    // that any HTML response — even one not matched by the middleware — still
    // ships a CSP header. Mirrors the directives in src/middleware.ts buildCSP().
    const baselineCsp = [
      "default-src 'self'",
      // No nonce here — middleware adds the nonce-bearing CSP on page responses.
      // 'unsafe-inline' on script-src is acceptable as a *fallback* because any
      // route that actually executes scripts goes through the middleware, which
      // replaces this header with a nonce-strict version.
      "script-src 'self' 'unsafe-inline' https://*.clerk.accounts.dev https://clerk.draftpokemon.com https://challenges.cloudflare.com https://eu-assets.i.posthog.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' https: data: blob:",
      "font-src 'self' data:",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://pokeapi.co https://raw.githubusercontent.com https://*.sentry.io https://*.ingest.sentry.io https://eu.i.posthog.com https://eu-assets.i.posthog.com https://vercel.live https://accounts.google.com https://discord.com https://*.clerk.accounts.dev https://clerk.draftpokemon.com https://api.clerk.com",
      "frame-src 'self' https://accounts.google.com https://discord.com https://www.youtube-nocookie.com https://*.clerk.accounts.dev https://challenges.cloudflare.com",
      // Framing is governed by CSP alone; a SAMEORIGIN X-Frame-Options header
      // contradicted this. OBS Browser Source loads /spectate/*/broadcast as a
      // top-level page, so it needs no frame allowance.
      "frame-ancestors 'none'",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
      "upgrade-insecure-requests",
    ].join('; ')

    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on'
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff'
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload'
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin'
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()'
          },
          {
            key: 'Content-Security-Policy',
            value: baselineCsp,
          },
        ],
      },
      {
        // The name holds a hash of the content, so a file never changes: returning visitors do not ask again.
        // Not format-manifest.json, which names the current files.
        source: '/data/:file([a-z0-9_-]+_[0-9a-f]{8}\\.json)',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ]
  },

  // PWA configuration
  reactStrictMode: true,

  // Production optimizations
  poweredByHeader: false,
};

// Sentry configuration options
const sentryWebpackPluginOptions = {
  // Additional config options for the Sentry webpack plugin
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,

  // Only enable in production or when SENTRY_DSN is set
  silent: !process.env.NEXT_PUBLIC_SENTRY_DSN,

  // Source-map upload needs SENTRY_AUTH_TOKEN; without it, skip the upload so the build never fails.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },

  // For all available options, see:
  // https://github.com/getsentry/sentry-webpack-plugin#options
};

// PWA configuration
const pwaConfig = withPWA({
  dest: 'public',
  register: true,
  skipWaiting: true,
  disable: process.env.NODE_ENV === 'development',
  runtimeCaching: [
    {
      urlPattern: /^https:\/\/raw\.githubusercontent\.com\/PokeAPI\/sprites\/.*/i,
      handler: 'CacheFirst',
      options: {
        cacheName: 'pokemon-sprites',
        expiration: {
          maxEntries: 1000,
          maxAgeSeconds: 7 * 24 * 60 * 60, // 7 days
        },
        cacheableResponse: {
          statuses: [0, 200],
        },
      },
    },
    // COST: Showdown animated GIFs are loaded as raw <img> across tournament
    // and team-builder views. CacheFirst here means repeat visits skip the
    // network entirely, cutting Vercel bandwidth egress for warm users.
    {
      urlPattern: /^https:\/\/play\.pokemonshowdown\.com\/sprites\/.*/i,
      handler: 'CacheFirst',
      options: {
        cacheName: 'showdown-sprites',
        expiration: {
          maxEntries: 1500,
          maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days — sprites are immutable
        },
        cacheableResponse: {
          statuses: [0, 200],
        },
      },
    },
    {
      urlPattern: /^https:\/\/pokeapi\.co\/api\/v2\/.*/i,
      handler: 'NetworkFirst',
      options: {
        cacheName: 'pokemon-api',
        expiration: {
          maxEntries: 100,
          maxAgeSeconds: 60 * 60, // 1 hour
        },
        networkTimeoutSeconds: 10,
      },
    },
    {
      urlPattern: /\.(?:js|css|woff2?)$/i,
      handler: 'StaleWhileRevalidate',
      options: {
        cacheName: 'static-resources',
        expiration: {
          maxEntries: 50,
          maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
        },
      },
    },
    // Matchup Prep works offline after one visit: coaches prep right before a
    // match. Hashed data files never change, so cache-first; the manifest
    // (names the current hashes) and the prep page itself are network-first
    // with a short timeout so a fresh deploy still wins when online.
    {
      urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
        sameOrigin && /^\/data\/(prep|pokemon_index|pokemon_forms)_[0-9a-f]+\.json$/.test(url.pathname),
      handler: 'CacheFirst',
      options: {
        cacheName: 'prep-data',
        expiration: { maxEntries: 12, maxAgeSeconds: 30 * 24 * 60 * 60 },
        cacheableResponse: { statuses: [200] },
      },
    },
    {
      urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
        sameOrigin && (url.pathname === '/data/format-manifest.json' || /^\/league\/[^/]+\/prep\/?$/.test(url.pathname)),
      handler: 'NetworkFirst',
      options: {
        cacheName: 'prep-pages',
        expiration: { maxEntries: 30, maxAgeSeconds: 30 * 24 * 60 * 60 },
        networkTimeoutSeconds: 3,
        cacheableResponse: { statuses: [200] },
      },
    },
    // SEC-AUDIT (vibe-security): never cache /api/* in the service worker.
    // The catch-all `^https?.*` rule below would otherwise stash auth-bearing
    // JSON responses (draft creation, AI analysis) in offlineCache — which is
    // a leak vector on shared devices.
    {
      urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/api/'),
      handler: 'NetworkOnly',
    },
    // Same-origin only: a cross-origin catch-all stored Authorization-bearing
    // Supabase REST rows in Cache Storage. Renamed so entries cached under the
    // old rule are never served again.
    {
      urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
        sameOrigin && !url.pathname.startsWith('/api/'),
      handler: 'NetworkFirst',
      options: {
        cacheName: 'offlineCache-v2',
        expiration: {
          maxEntries: 200,
          maxAgeSeconds: 24 * 60 * 60, // 24 hours
        },
        networkTimeoutSeconds: 10,
      },
    },
  ],
});

// Make sure adding Sentry options is the last code to run before exporting
const configWithPWA = pwaConfig(nextConfig);

// Only use Sentry in production if DSN is set
const finalConfig = process.env.NEXT_PUBLIC_SENTRY_DSN && process.env.NODE_ENV === 'production'
  ? withSentryConfig(configWithPWA, sentryWebpackPluginOptions)
  : configWithPWA;

export default finalConfig;