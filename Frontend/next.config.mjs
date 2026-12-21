// `npm run dev:lan` (scripts/dev-lan.cjs) passes this PC's LAN addresses so Next's dev server
// accepts requests from phones and tablets on the same Wi-Fi. Empty (a no-op) everywhere else.
import { fileURLToPath } from 'node:url';
const lanHosts = (process.env.AZ_DEV_LAN_HOSTS ?? "").split(",").map(h => h.trim()).filter(Boolean);

/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingRoot: fileURLToPath(new URL('.', import.meta.url)),
  allowedDevOrigins: lanHosts,
  // Lets a second dev server (e.g. the Galaxy one) use its own build folder so two servers never share .next.
  distDir: process.env.AZ_DIST_DIR || ".next",
  poweredByHeader: false,
  async headers() {
    // Conservative set that cannot break pages. A full script-src CSP needs nonces for Next's inline scripts
    // and an audit of third-party hosts, so only framing/base/object restrictions are enforced here.
    return [{
      source: "/:path*",
      headers: [
        { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), payment=(self)" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'" },
      ],
    }];
  },
  serverExternalPackages: ["@contentauth/c2pa-node"],
  // Dev server only: keep compiled routes for an hour instead of ~25 s. Without this, the AZTrade AI route
  // recompiles (40-50 s) on almost every use, which is longer than the AZTrade backend waits for it.
  onDemandEntries: { maxInactiveAge: 60 * 60 * 1000, pagesBufferLength: 40 },
};

export default nextConfig;
