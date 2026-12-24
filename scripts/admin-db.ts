import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { env } from "../src/server/env";

/** Runs `work` as the login that owns the tables. Never used by the web app. */
export async function withAdminDb<T>(work: (db: PrismaClient) => Promise<T>): Promise<T> {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: env("DIRECT_URL") }) });
  try {
    return await work(db);
  } finally {
    await db.$disconnect();
  }
}

export function runScript(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
