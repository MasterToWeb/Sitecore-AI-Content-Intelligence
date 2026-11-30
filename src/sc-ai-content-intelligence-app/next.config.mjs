import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

/**
 * Origins allowed to embed this app in an iframe. Sitecore Pages and the Cloud Portal
 * are served from *.sitecorecloud.io. Override with FRAME_ANCESTORS (space-separated)
 * if your tenant uses another host. Read at build time.
 */
const frameAncestors = process.env.FRAME_ANCESTORS?.trim() || "'self' https://*.sitecorecloud.io";

const securityHeaders = [
  { key: "Content-Security-Policy", value: `frame-ancestors ${frameAncestors}` },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_APP_VERSION: pkg.version,
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // The app has a single extension route.
  async redirects() {
    return [{ source: "/", destination: "/content-intelligence", permanent: false }];
  },
};

export default nextConfig;
