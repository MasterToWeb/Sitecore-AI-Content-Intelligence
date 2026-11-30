import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION: pkg.version,
  },
  // The app has a single extension route.
  async redirects() {
    return [{ source: "/", destination: "/content-intelligence", permanent: false }];
  },
};

export default nextConfig;
