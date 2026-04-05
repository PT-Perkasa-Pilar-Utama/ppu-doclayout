import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DocLayoutService } from "../src/processor/doclayout.service.js";

const imgFile = Bun.file(import.meta.dir + "/../assets/paper-1.png");
const imageBuffer = await imgFile.arrayBuffer();

describe("DocLayoutService Initialization", () => {
  let service: DocLayoutService | null = null;

  afterEach(async () => {
    if (service) {
      await service.destroy();
      service = null;
    }
  });

  test("should initialize with default models from GitHub", async () => {
    service = new DocLayoutService();
    await service.initialize();
    expect(service.isInitialized()).toBe(true);

    const result = await service.analyze(imageBuffer);
    expect(result.boxes.length).toBeGreaterThan(0);
  }, 120000);

  test("should not re-initialize if already initialized", async () => {
    service = new DocLayoutService();
    await service.initialize();
    expect(service.isInitialized()).toBe(true);

    // Second call should be a no-op
    await service.initialize();
    expect(service.isInitialized()).toBe(true);
  }, 120000);
});

describe("DocLayoutService.analyze()", () => {
  let service: DocLayoutService;

  beforeEach(async () => {
    service = new DocLayoutService();
    await service.initialize();
  }, 120000);

  afterEach(async () => {
    await service.destroy();
  });

  test("should return DocLayoutResult with boxes array", async () => {
    const result = await service.analyze(imageBuffer);

    expect(result).toBeObject();
    expect(result).toHaveProperty("boxes");
    expect(result.boxes).toBeArray();
    expect(result.boxes.length).toBeGreaterThan(0);
  });

  test("should return LayoutBox with correct structure", async () => {
    const result = await service.analyze(imageBuffer);
    const firstBox = result.boxes[0]!;

    expect(firstBox).toHaveProperty("label");
    expect(firstBox).toHaveProperty("labelIndex");
    expect(firstBox).toHaveProperty("score");
    expect(firstBox).toHaveProperty("box");

    expect(firstBox.label).toBeString();
    expect(firstBox.labelIndex).toBeNumber();
    expect(firstBox.score).toBeNumber();
    expect(firstBox.score).toBeGreaterThan(0);
    expect(firstBox.score).toBeLessThanOrEqual(1);
    expect(firstBox.box).toBeArray();
    expect(firstBox.box.length).toBe(4);
  });

  test("should filter results by threshold", async () => {
    const highThresholdService = new DocLayoutService({
      detection: { threshold: 0.9 },
    });
    await highThresholdService.initialize();

    const highResult = await highThresholdService.analyze(imageBuffer);
    const lowResult = await service.analyze(imageBuffer);

    expect(highResult.boxes.length).toBeLessThanOrEqual(
      lowResult.boxes.length,
    );

    for (const box of highResult.boxes) {
      expect(box.score).toBeGreaterThanOrEqual(0.9);
    }

    await highThresholdService.destroy();
  }, 120000);

  test("should return labels from the known LABELS list", async () => {
    const { LABELS } = await import("../src/constants.js");
    const result = await service.analyze(imageBuffer);

    for (const box of result.boxes) {
      expect(LABELS).toContain(box.label);
    }
  });

  test("should produce consistent results across multiple calls", async () => {
    const result1 = await service.analyze(imageBuffer);
    const result2 = await service.analyze(imageBuffer);

    expect(result1.boxes.length).toBe(result2.boxes.length);
    for (let i = 0; i < result1.boxes.length; i++) {
      expect(result1.boxes[i]!.label).toBe(result2.boxes[i]!.label);
      expect(result1.boxes[i]!.score).toBe(result2.boxes[i]!.score);
    }
  });

  test("should analyze multiple sample images", async () => {
    const images = ["paper-1.png", "paper-2.png", "resume-1.png", "book-1.png"];

    for (const imageName of images) {
      const file = Bun.file(import.meta.dir + `/../assets/${imageName}`);
      const buffer = await file.arrayBuffer();
      const result = await service.analyze(buffer);

      expect(result.boxes.length).toBeGreaterThan(0);
    }
  });
});

describe("DocLayoutService lifecycle", () => {
  test("should throw when analyzing before initialization", async () => {
    const service = new DocLayoutService();

    expect(service.analyze(imageBuffer)).rejects.toThrow(
      "DocLayoutService is not initialized",
    );
  });

  test("should handle sequential analyses without leaks", async () => {
    const service = new DocLayoutService();
    await service.initialize();

    for (let i = 0; i < 3; i++) {
      const result = await service.analyze(imageBuffer);
      expect(result.boxes.length).toBeGreaterThan(0);
    }

    await service.destroy();
  }, 120000);

  test("destroy is safe to call without initialization", async () => {
    const service = new DocLayoutService();
    await service.destroy();
    expect(service.isInitialized()).toBe(false);
  });
});
