import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Architecture rule: only the worker calls Coupang; the web app reads the DB only.
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "@repo/coupang", message: "Only apps/worker may call Coupang. The web app reads the DB." }],
          patterns: [{ group: ["@repo/coupang/*"], message: "Only apps/worker may call Coupang." }],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
