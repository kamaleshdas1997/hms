import { localEnv, rebuildDatabase } from "../tests/local-stack";

export default async function setup(): Promise<void> {
  const env = localEnv("hms_e2e");
  await rebuildDatabase(env);
  Object.assign(process.env, env); // for the create-super-user command
}
