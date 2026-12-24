import next from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

const config = [
  { ignores: ["src/generated/**", ".next/**", "next-env.d.ts", "test-results/**", "playwright-report/**"] },
  ...next,
  ...typescript,
  {
    // src/shared runs in the browser and on the server, which offline use needs.
    files: ["src/shared/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: ["@/server/*", "node:*", "pg", "next/*"] }],
    },
  },
];

export default config;
