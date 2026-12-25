import path from "node:path";
import { defineConfig } from "vitest/config";
import { localEnv } from "./tests/local-stack";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    testTimeout: 20_000, // passwords are slow to hash on purpose
    hookTimeout: 20_000,
    projects: [
      {
        extends: true,
        test: {
          name: "shared",
          include: ["tests/*.test.ts"],
          globalSetup: "tests/global-setup.ts",
        },
      },
      {
        // The device's own database, run on an in-memory IndexedDB. No server needed.
        extends: true,
        test: {
          name: "local",
          include: ["tests/local/*.test.ts"],
          setupFiles: ["fake-indexeddb/auto"],
        },
      },
      {
        // Tests that change settings every hotel reads, such as the default permissions.
        // They get a database of their own, so they cannot disturb the tests above.
        extends: true,
        test: {
          name: "isolated",
          include: ["tests/isolated/*.test.ts"],
          globalSetup: "tests/isolated-setup.ts",
          env: localEnv("hms_test_isolated"),
        },
      },
    ],
  },
});
