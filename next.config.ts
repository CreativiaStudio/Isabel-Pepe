import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === 'production';

const cspDirectives = [
  "default-src 'self'",
  // 'unsafe-eval' is only required by React dev error stacks; never allowed in production
  `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"} https://www.googletagmanager.com https://*.googletagmanager.com https://www.google-analytics.com https://connect.facebook.net https://analytics.tiktok.com https://js.stripe.com https://*.stripe.com`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev https://aarojhgdvzeorhimszpk.supabase.co https://www.facebook.com https://*.facebook.com https://*.google-analytics.com https://*.googletagmanager.com https://analytics.tiktok.com",
  "media-src 'self' blob: https://pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev",
  "connect-src 'self' https://aarojhgdvzeorhimszpk.supabase.co wss://aarojhgdvzeorhimszpk.supabase.co https://*.google-analytics.com https://analytics.google.com https://*.googletagmanager.com https://www.google.com https://www.facebook.com https://*.facebook.com https://connect.facebook.net https://analytics.tiktok.com https://*.tiktok.com https://*.tiktokw.us https://api.stripe.com https://*.stripe.com",
  "frame-src 'self' https://www.facebook.com https://js.stripe.com https://hooks.stripe.com https://*.stripe.com https://www.googletagmanager.com",
  "form-action 'self' https://checkout.stripe.com https://www.facebook.com",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  ...(isProd ? ["upgrade-insecure-requests"] : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['sharp'],
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
  images: {
    dangerouslyAllowSVG: false,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'pub-69fc98b4654c4a76b9ce99bd374126e4.r2.dev',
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
            value: cspDirectives.join('; '),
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
