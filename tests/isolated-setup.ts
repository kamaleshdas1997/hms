import { localEnv, rebuildDatabase } from "./local-stack";

// The settings reach the tests through `env` in vitest.config.ts, not process.env, so
// that they do not replace the ones the other tests use.
export default async function setup(): Promise<void> {
  await rebuildDatabase(localEnv("hms_test_isolated"));
}
