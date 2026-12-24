import type { NextConfig } from 'next';

/** The garage TV's page and its data: a private link, never kept by a cache, found by a search or framed. */
const GARAGE_HEADERS = [
  { key: 'Cache-Control', value: 'private, no-store' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Frame-Options', value: 'DENY' },
];

const nextConfig: NextConfig = {
  // react-pdf ships its own font/layout engines; keep it out of the server bundle.
  serverExternalPackages: ['@react-pdf/renderer'],
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      { source: '/garage/:path*', headers: GARAGE_HEADERS },
      { source: '/api/public/garage/:path*', headers: GARAGE_HEADERS },
    ];
  },
};

export default nextConfig;
