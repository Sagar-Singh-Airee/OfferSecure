import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express, { type Request, type Response } from "express";
import { createServer as createViteServer } from "vite";
import { createExpressApp } from "./server/app.js";
import { getSettings, type AppSettings } from "./server/config.js";
import { store, type AppStore } from "./server/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "frontend");
const distDir = path.resolve(frontendRoot, "dist");

/**
 * Mounts either prebuilt production static assets (with SPA fallback) or Vite dev middleware
 * onto the configured OfferSecure Express application.
 */
export async function createConfiguredServer(
  settings: AppSettings,
  appStore: AppStore = store,
  isProd = process.env.NODE_ENV === "production",
  staticDir = distDir,
): Promise<express.Express> {
  appStore.setDataFilePath(settings.dataFilePath);
  await appStore.seedDemoData(settings);

  const app = createExpressApp(settings, appStore);

  if (!isProd) {
    const vite = await createViteServer({
      root: frontendRoot,
      configFile: path.resolve(frontendRoot, "vite.config.ts"),
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(staticDir));
    app.get("*", (_req: Request, res: Response) => {
      const indexHtml = path.join(staticDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Build artifacts not found.");
      }
    });
  }

  return app;
}

/**
 * Creates a graceful shutdown handler that flushes WAL state and closes the HTTP server.
 */
export function createShutdownHandler(
  httpServer: Pick<http.Server, "close">,
  appStore: Pick<AppStore, "flushSync"> = store,
  onExit: (code: number) => void = (code) => process.exit(code),
): (exitCode?: number) => void {
  let shuttingDown = false;
  return (exitCode = 0): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      appStore.flushSync();
    } catch (flushErr) {
      console.error("Failed to flush store during shutdown:", flushErr);
    }
    const forceExitTimer = setTimeout(() => onExit(exitCode), 5000);
    forceExitTimer.unref();
    httpServer.close(() => onExit(exitCode));
  };
}

/**
 * Boots the OfferSecure backend API alongside Vite dev middleware (development)
 * or prebuilt static frontend assets (production) with graceful WAL flush on exit.
 */
async function main(): Promise<void> {
  const settings = getSettings();
  const app = await createConfiguredServer(settings, store);
  const port = Number(process.env.PORT) || 3000;
  const httpServer = app.listen(port, "0.0.0.0", () => {
    console.log(`OfferSecure listening on http://0.0.0.0:${port}`);
  });

  const shutdown = createShutdownHandler(httpServer, store);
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

const isEntrypoint = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  main().catch((err) => {
    console.error("Failed to start OfferSecure server:", err);
    process.exit(1);
  });
}
