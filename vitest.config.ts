import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "frontend/src/**/*.test.{ts,tsx}",
      "server/__tests__/**/*.test.{ts,tsx}",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: [
        "server.ts",
        "server/**/*.ts",
        "shared/**/*.ts",
        "frontend/src/**/*.{ts,tsx}",
      ],
      exclude: [
        "**/__tests__/**",
        "**/*.test.{ts,tsx}",
        "**/vite-env.d.ts",
        "frontend/src/main.tsx",
      ],
      thresholds: {
        lines: 90,
        statements: 90,
        functions: 89,
        branches: 83,
      },
    },
  },
});
