import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// All backend route prefixes — keep in sync with FastAPI router.
const API_ROUTES = [
  "/auth",
  "/offers",
  "/shares",
  "/me",
  "/reports",
  "/blacklist",
  "/issuer",
  "/moderation",
  "/admin",
  "/verify",
];

// In production the VITE_API_BASE_URL build-arg is set to the real API origin.
// In development Vite proxies every backend route so the browser stays same-origin
// and the CORS + cookie headaches vanish entirely.
const BACKEND = process.env.VITE_API_BASE_URL ?? "http://localhost:8000";

export default defineConfig({
  plugins: [react()],
  build: {
    sourcemap: false,
  },
  server: {
    port: 5173,
    proxy: Object.fromEntries(
      API_ROUTES.map((route) => [
        route,
        {
          target: BACKEND,
          changeOrigin: true,
          // Forward cookies so the HttpOnly refresh cookie round-trips correctly.
          cookieDomainRewrite: "localhost",
        },
      ]),
    ),
  },
});
