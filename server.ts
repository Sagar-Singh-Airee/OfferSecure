import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Request, type Response } from "express";
import { createServer as createViteServer } from "vite";
import { createExpressApp } from "./server/app.js";
import { getSettings } from "./server/config.js";
import { store } from "./server/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "frontend");
const distDir = path.resolve(frontendRoot, "dist");

/**
 * Boots the OfferSecure backend API alongside Vite dev middleware (development)
 * or prebuilt static frontend assets (production) with graceful WAL flush on exit.
 */
async function main(): Promise<void> {
  const settings = getSettings();
  store.setDataFilePath(settings.dataFilePath);
  await store.seedDemoData(settings);

  const app = createExpressApp(settings, store);

  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const vite = await createViteServer({
      root: frontendRoot,
      configFile: path.resolve(frontendRoot, "vite.config.ts"),
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Build artifacts not found.");
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const httpServer = app.listen(port, "0.0.0.0", () => {
    console.log(`OfferSecure listening on http://0.0.0.0:${port}`);
  });

  let shuttingDown = false;
  const shutdown = (exitCode = 0): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      store.flushSync();
    } catch (flushErr) {
      console.error("Failed to flush store during shutdown:", flushErr);
    }
    const forceExitTimer = setTimeout(() => process.exit(exitCode), 5000);
    forceExitTimer.unref();
    httpServer.close(() => process.exit(exitCode));
  };

  process.once("SIGINT", () => shutdown(0));
  process.once("SIGTERM", () => shutdown(0));
  process.once("uncaughtException", (err) => {
    console.error("Uncaught exception in OfferSecure server:", err);
    shutdown(1);
  });
  process.once("unhandledRejection", (reason) => {
    console.error("Unhandled promise rejection in OfferSecure server:", reason);
    shutdown(1);
  });
}

main().catch((err) => {
  console.error("Failed to start OfferSecure server:", err);
  process.exit(1);
});
