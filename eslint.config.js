import js from "@eslint/js";
import jsxA11y from "eslint-plugin-jsx-a11y";
import sonarjs from "eslint-plugin-sonarjs";
import tseslint from "typescript-eslint";

/**
 * Unified flat ESLint configuration enforcing accessibility, SonarJS bug/smell checks,
 * strict type hygiene, low complexity, and clean control flow across server and frontend.
 */
export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  sonarjs.configs.recommended,
  {
    files: ["server.ts", "server/**/*.ts", "shared/**/*.ts", "frontend/src/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      eqeqeq: ["error", "always"],
      "no-var": "error",
      "prefer-const": "error",
      "no-duplicate-imports": "error",
      "no-useless-catch": "error",
    },
  },
  {
    files: ["server.ts", "server/**/*.ts", "shared/**/*.ts", "frontend/src/**/*.{ts,tsx}"],
    ignores: ["**/__tests__/**", "**/*.test.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "error",
      complexity: ["error", 16],
    },
  },
  {
    files: ["frontend/src/**/*.{ts,tsx}"],
    plugins: { "jsx-a11y": jsxA11y },
    rules: {
      ...jsxA11y.configs.recommended.rules,
      "no-console": ["error", { allow: ["error"] }],
    },
  },
  {
    files: ["server.ts", "server/**/*.ts"],
    rules: {
      "no-console": "off",
    },
  },
  {
    ignores: ["**/dist/**", "**/node_modules/**", "frontend/public/**"],
  },
);
