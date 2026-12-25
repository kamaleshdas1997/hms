import { defineConfig, devices } from "@playwright/test";
import { localEnv } from "./tests/local-stack";

const PORT = 3100;

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", actionTimeout: 15_000 },
  projects: [
    { name: "desktop", use: devices["Desktop Chrome"] },
    { name: "phone", use: devices["Pixel 7"] },
  ],
  webServer: {
    command: `npm run build && npm start -- --port ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    env: { ...localEnv("hms_e2e"), PHOTO_STORE: "memory" },
    timeout: 180_000,
  },
});
