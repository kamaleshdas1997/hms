import type { NextConfig } from "next";

// A new id for every build. The service worker carries it, so that browsers replace the
// files they saved. Set GITHUB_SHA in CI to make builds repeatable.
const buildId = process.env.GITHUB_SHA ?? String(Date.now());

const config: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["pg"],
  generateBuildId: async () => buildId,
  env: { BUILD_ID: buildId },
};

export default config;
