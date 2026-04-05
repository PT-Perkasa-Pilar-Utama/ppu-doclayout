import { describe, expect, test } from "bun:test";

/**
 * Unit tests for the web support module structure.
 * Verifies that web entry point exports are correctly wired up
 * and that web services don't pull in Node-specific dependencies.
 */

describe("Web module exports", () => {
  test("src/web/index.ts exports DocLayoutService", async () => {
    const mod = await import("../src/web/index.js");
    expect(mod.DocLayoutService).toBeDefined();
    expect(typeof mod.DocLayoutService).toBe("function");
  });

  test("src/web/index.ts exports shared constants", async () => {
    const mod = await import("../src/web/index.js");
    expect(mod.DEFAULT_DOCLAYOUT_OPTIONS).toBeDefined();
    expect(mod.DEFAULT_DETECTION_OPTIONS).toBeDefined();
    expect(mod.DEFAULT_DEBUGGING_OPTIONS).toBeDefined();
    expect(mod.DEFAULT_SESSION_OPTIONS).toBeDefined();
    expect(mod.LABELS).toBeDefined();
    expect(mod.MODEL_BASE_URL).toBeDefined();
    expect(mod.MODEL_INPUT_SIZE).toBeDefined();
  });

  test("DEFAULT_DOCLAYOUT_OPTIONS has expected shape", async () => {
    const mod = await import("../src/web/index.js");
    const opts = mod.DEFAULT_DOCLAYOUT_OPTIONS;

    expect(opts).toHaveProperty("model");
    expect(opts).toHaveProperty("detection");
    expect(opts).toHaveProperty("debugging");
    expect(opts).toHaveProperty("session");
  });

  test("LABELS has 25 entries", async () => {
    const mod = await import("../src/web/index.js");
    expect(mod.LABELS.length).toBe(25);
  });
});

describe("Web DocLayoutService instantiation", () => {
  test("can create DocLayoutService instance with default options", async () => {
    const { DocLayoutService } = await import("../src/web/index.js");

    const service = new DocLayoutService();
    expect(service).toBeDefined();
    expect(service.isInitialized()).toBe(false);
  });

  test("can create DocLayoutService instance with custom options", async () => {
    const { DocLayoutService } = await import("../src/web/index.js");

    const service = new DocLayoutService({
      detection: { threshold: 0.7 },
      debugging: { verbose: false },
    });
    expect(service).toBeDefined();
    expect(service.isInitialized()).toBe(false);
  });

  test("analyze throws when not initialized", async () => {
    const { DocLayoutService } = await import("../src/web/index.js");

    const service = new DocLayoutService();
    expect(
      service.analyze(new ArrayBuffer(10) as any),
    ).rejects.toThrow("Initialization is handled proactively");
  });

  test("destroy is safe to call without initialization", async () => {
    const { DocLayoutService } = await import("../src/web/index.js");

    const service = new DocLayoutService();
    await service.destroy();
    expect(service.isInitialized()).toBe(false);
  });
});

describe("Web services do not import Node-specific modules", () => {
  test("web doclayout service file does not import fs, path, or os", async () => {
    const content = await Bun.file(
      "./src/web/doclayout.service.web.ts",
    ).text();
    expect(content).not.toContain('from "fs"');
    expect(content).not.toContain('from "path"');
    expect(content).not.toContain('from "os"');
    expect(content).not.toContain("onnxruntime-node");
  });

  test("web platform provider does not import Node modules", async () => {
    const content = await Bun.file("./src/web/platform.web.ts").text();
    expect(content).not.toContain('from "fs"');
    expect(content).not.toContain('from "path"');
    expect(content).not.toContain('from "os"');
    expect(content).not.toContain("onnxruntime-node");
  });

  test("web services use onnxruntime-web", async () => {
    const service = await Bun.file(
      "./src/web/doclayout.service.web.ts",
    ).text();
    expect(service).toContain("onnxruntime-web");
  });
});

describe("Shared modules are reused in web path", () => {
  test("web index re-exports shared interface types", async () => {
    const content = await Bun.file("./src/web/index.ts").text();
    expect(content).toContain("../interface.js");
    expect(content).toContain("../constants.js");
  });

  test("constants exports match between main and web", async () => {
    const mainMod = await import("../src/constants.js");
    const webMod = await import("../src/web/index.js");

    expect(webMod.DEFAULT_DOCLAYOUT_OPTIONS).toEqual(
      mainMod.DEFAULT_DOCLAYOUT_OPTIONS,
    );
    expect(webMod.DEFAULT_DETECTION_OPTIONS).toEqual(
      mainMod.DEFAULT_DETECTION_OPTIONS,
    );
    expect(webMod.DEFAULT_DEBUGGING_OPTIONS).toEqual(
      mainMod.DEFAULT_DEBUGGING_OPTIONS,
    );
  });
});
