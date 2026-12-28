import { defineConfig, devices } from "@playwright/test";
import { localEnv } from "./tests/local-stack";

const PORT = 3100;

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  forbidOnly: Boolean(process.env.CI),
  use: { screenshot: "only-on-failure", baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", actionTimeout: 15_000 },
  projects: [
    { name: "desktop", use: devices["Desktop Chrome"] },
    { name: "phone", use: devices["Pixel 7"] },
  ],
  webServer: {
    command: `npm run build && npm start -- --port ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    // All browser tests come from one address, so the limits are lifted for them.
    env: { ...localEnv("hms_e2e"), NEXT_PUBLIC_SHOW_OFFLINE: "1", PHOTO_STORE: "memory", RATE_LIMIT_AUTH_PER_MINUTE: "100000", RATE_LIMIT_API_PER_MINUTE: "100000" },
    timeout: 180_000,
  },
});
