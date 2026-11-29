import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "frontend/src/**/*.test.{ts,tsx}",
      "server/__tests__/**/*.test.{ts,tsx}",
    ],
  },
});
