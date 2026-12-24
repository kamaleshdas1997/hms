import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

if (existsSync(".env")) process.loadEnvFile(".env"); // does not replace values already set

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Empty while `prisma generate` runs at install time, before a database is set up.
  datasource: { url: process.env.DIRECT_URL ?? "" },
});
