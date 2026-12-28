import type { NextConfig } from "next";

const supabaseOrigin = (() => {
  try {
    const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    return raw ? new URL(raw).origin : "";
  } catch {
    return "";
  }
})();

const r2Origin = (() => {
  try {
    const raw = process.env.R2_PUBLIC_URL?.trim();
    return raw ? new URL(raw).origin : "";
  } catch {
    return "";
  }
})();

const cspDirectives = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https://*.workers.dev https://tiles.openfreemap.org ${supabaseOrigin} ${r2Origin}`.trim(),
  `media-src 'self' blob: https://*.workers.dev ${supabaseOrigin} ${r2Origin}`.trim(),
  "font-src 'self' data: https://tiles.openfreemap.org",
  `connect-src 'self' https://tiles.openfreemap.org https://*.workers.dev https://*.r2.cloudflarestorage.com ${supabaseOrigin} ${r2Origin}`.trim(),
  "worker-src 'self' blob:",
].join("; ");

const securityHeaders = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(self), geolocation=(self), microphone=()",
  },
  { key: "Content-Security-Policy", value: cspDirectives },
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
