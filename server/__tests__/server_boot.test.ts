import EventEmitter from "node:events";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("server.ts lifecycle, dev middleware, shutdown timeout, and entrypoint branches", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("mounts Vite dev middleware when isProd is false and enforces the 5s shutdown force-exit timer", async () => {
    const fakeMiddleware = (_req: unknown, _res: unknown, next: () => void) => next();
    const createServerMock = vi.fn(async () => ({ middlewares: fakeMiddleware }));
    vi.doMock("vite", () => ({ createServer: createServerMock }));

    const { createConfiguredServer, createShutdownHandler } = await import("../../server.js");
    const { getSettings } = await import("../config.js");
    const { AppStore } = await import("../store.js");

    const settings = { ...getSettings(), dataFilePath: ":memory:" };
    const app = await createConfiguredServer(settings, new AppStore(":memory:"), false);
    expect(app).toBeDefined();
    expect(createServerMock).toHaveBeenCalledTimes(1);

    // Default arguments & 5-second force exit timer when httpServer.close never invokes callback
    vi.useFakeTimers();
    const stalledServer = { close: vi.fn() };
    const onExit = vi.fn();
    const shutdown = createShutdownHandler(stalledServer as never, { flushSync: vi.fn() }, onExit);
    shutdown();
    expect(stalledServer.close).toHaveBeenCalledTimes(1);
    expect(onExit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(5000);
    expect(onExit).toHaveBeenCalledWith(0);

    // Default store & process.exit callback signature
    const defaultExitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const immediateServer = { close: vi.fn((cb?: () => void) => cb?.()) };
    const defaultShutdown = createShutdownHandler(immediateServer as never);
    defaultShutdown(2);
    expect(defaultExitSpy).toHaveBeenCalledWith(2);
  });

  it("executes entrypoint main(), binds port, and handles SIGINT, SIGTERM, uncaughtException, and unhandledRejection", async () => {
    const signalBus = new EventEmitter();
    const fakeServer = {
      close: vi.fn((cb?: () => void) => cb?.()),
    };
    const listenMock = vi.fn((_port: number, _host: string, cb?: () => void) => {
      cb?.();
      return fakeServer;
    });
    const useMock = vi.fn();

    vi.doMock("../app.js", () => ({
      createExpressApp: vi.fn(() => ({ use: useMock })),
    }));
    vi.doMock("vite", () => ({
      createServer: vi.fn(async () => ({ middlewares: (_r: unknown, _s: unknown, n: () => void) => n() })),
    }));
    vi.doMock("../store.js", async () => {
      const actual = await vi.importActual<typeof import("../store.js")>("../store.js");
      return {
        ...actual,
        store: new actual.AppStore(":memory:"),
      };
    });

    const prevArgv1 = process.argv[1];
    const prevNodeEnv = process.env.NODE_ENV;
    const prevEnv = process.env.ENV;
    const prevPort = process.env.PORT;
    const prevDataFile = process.env.OFFERSECURE_DATA_FILE;

    process.argv[1] = path.resolve(process.cwd(), "server.ts");
    process.env.NODE_ENV = "test";
    process.env.ENV = "demo";
    process.env.PORT = "3999";
    process.env.OFFERSECURE_DATA_FILE = ":memory:";

    const onceSpy = vi.spyOn(process, "once").mockImplementation(((event: string, listener: (...args: unknown[]) => void) => {
      signalBus.once(event, listener);
      return process;
    }) as never);
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    // Override createConfiguredServer return by spying on express app via createExpressApp mock
    const fakeApp = { use: useMock, listen: listenMock };
    vi.doMock("../app.js", () => ({
      createExpressApp: vi.fn(() => fakeApp),
    }));

    try {
      await import("../../server.js");
      await vi.waitFor(() => expect(listenMock).toHaveBeenCalledWith(3999, "0.0.0.0", expect.any(Function)));
      expect(onceSpy).toHaveBeenCalledWith("SIGINT", expect.any(Function));
      expect(onceSpy).toHaveBeenCalledWith("SIGTERM", expect.any(Function));
      expect(onceSpy).toHaveBeenCalledWith("uncaughtException", expect.any(Function));
      expect(onceSpy).toHaveBeenCalledWith("unhandledRejection", expect.any(Function));
      expect(consoleLogSpy).toHaveBeenCalledWith("OfferSecure listening on http://0.0.0.0:3999");

      signalBus.emit("SIGINT");
      signalBus.emit("SIGTERM");
      signalBus.emit("uncaughtException", new Error("boom"));
      signalBus.emit("unhandledRejection", "rejected");
      expect(exitSpy).toHaveBeenCalled();
      expect(consoleErrorSpy).toHaveBeenCalled();
    } finally {
      process.argv[1] = prevArgv1;
      process.env.NODE_ENV = prevNodeEnv;
      process.env.ENV = prevEnv;
      process.env.PORT = prevPort;
      process.env.OFFERSECURE_DATA_FILE = prevDataFile;
    }
  });

  it("logs and exits with code 1 when entrypoint main() rejects during startup", async () => {
    vi.doMock("../config.js", () => ({
      getSettings: vi.fn(() => {
        throw new Error("missing production secret");
      }),
    }));
    const prevArgv1 = process.argv[1];
    process.argv[1] = path.resolve(process.cwd(), "server.ts");
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      await import("../../server.js");
      await vi.waitFor(() => expect(exitSpy).toHaveBeenCalledWith(1));
      expect(errorSpy).toHaveBeenCalledWith(
        "Failed to start OfferSecure server:",
        expect.objectContaining({ message: "missing production secret" }),
      );
    } finally {
      process.argv[1] = prevArgv1;
    }
  });
});
