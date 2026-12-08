import type { NextConfig } from "next";
import fs from "fs";
import path from "path";



const nextConfig: NextConfig = {
  serverExternalPackages: ['sharp'],
  experimental: {
    serverActions: {
      bodySizeLimit: '50mb', // Aumentato da 1MB a 50MB per consentire caricamenti multipli
    },
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.r2.dev',
      },
    ],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.googletagmanager.com https://*.googletagmanager.com https://www.google-analytics.com https://connect.facebook.net https://analytics.tiktok.com https://js.stripe.com https://*.stripe.com",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' data: https://fonts.gstatic.com",
              "img-src 'self' data: blob: https://*.r2.dev https://*.supabase.co https://www.facebook.com https://*.facebook.com https://*.google-analytics.com https://*.googletagmanager.com https://images.unsplash.com https://analytics.tiktok.com",
              "media-src 'self' blob: https://*.r2.dev",
              "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.google-analytics.com https://analytics.google.com https://*.googletagmanager.com https://www.google.com https://www.facebook.com https://*.facebook.com https://connect.facebook.net https://analytics.tiktok.com https://*.tiktok.com https://*.tiktokw.us https://api.stripe.com https://*.stripe.com",
              "frame-src 'self' https://www.facebook.com https://js.stripe.com https://hooks.stripe.com https://*.stripe.com https://www.googletagmanager.com",
              "frame-ancestors 'self'",
              "object-src 'none'",
              "base-uri 'self'",
            ].join('; '),
          },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: '/tiktok',
        destination: '/?utm_source=tiktok&utm_medium=organic_social&utm_campaign=bio_link',
        permanent: false,
      },
      {
        source: '/bio',
        destination: '/?utm_source=social_bio&utm_medium=organic_social&utm_campaign=bio_link',
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
