import type { NextConfig } from "next";
import { securityHeaders } from "./src/shared/security-headers";

// A new id for every build. The service worker carries it, so that browsers replace the
// files they saved. Set GITHUB_SHA in CI to make builds repeatable.
const buildId = process.env.GITHUB_SHA ?? String(Date.now());

const config: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders({ supabaseUrl: process.env.NEXT_SUPABASE_URL, dev: process.env.NODE_ENV !== "production" }) }];
  },
  poweredByHeader: false,
  serverExternalPackages: ["pg"],
  // The migrations are read from disk when a hotel is made (src/server/provision.ts), so they must travel with the app.
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
  generateBuildId: async () => buildId,
  env: { BUILD_ID: buildId },
};

export default config;
