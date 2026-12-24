import { localEnv, rebuildDatabase } from "./local-stack";

export default async function setup(): Promise<void> {
  const env = localEnv("hms_test");
  await rebuildDatabase(env);
  Object.assign(process.env, env);
}
