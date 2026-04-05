import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import * as ort from "onnxruntime-node";
import * as os from "os";
import * as path from "path";
import { Canvas } from "ppu-ocv";
import { BaseDocLayoutService } from "../core/base-doclayout.service.js";
import { MODEL_BASE_URL } from "../constants.js";
import type {
  DocLayoutOptions,
  DocLayoutResult,
  DocLayoutResultWithMasks,
} from "../interface.js";
import { NodePlatformProvider } from "./platform.node.js";

const CACHE_DIR = path.join(os.homedir(), ".cache", "ppu-doclayout");

/**
 * Document layout analysis service for Node.js and Bun.
 *
 * Analyzes document images to detect layout regions (text, tables, images, etc.)
 * with bounding boxes in reading order.
 *
 * @example
 * ```ts
 * const service = new DocLayoutService();
 * await service.initialize();
 * const result = await service.analyze(imageBuffer);
 * console.log(result.boxes);
 * await service.destroy();
 * ```
 */
export class DocLayoutService extends BaseDocLayoutService {
  public constructor(options?: DocLayoutOptions) {
    super(new NodePlatformProvider(), options);
  }

  /**
   * Fetches a resource from a URL and caches it locally.
   */
  private async _fetchAndCache(url: string): Promise<ArrayBuffer> {
    const fileName = path.basename(new URL(url).pathname);
    const cachePath = path.join(CACHE_DIR, fileName);

    if (existsSync(cachePath)) {
      this.log(`Loading cached resource from: ${cachePath}`);
      const buf = readFileSync(cachePath);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    }

    console.log(
      `[DocLayoutService] Downloading resource: ${fileName}\n` +
        `                   Cached at: ${CACHE_DIR}`,
    );
    this.log(`Fetching resource from URL: ${url}`);

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch resource from ${url}`);
    }
    if (!response.body) {
      throw new Error("Response body is null or undefined");
    }

    const contentLength = response.headers.get("Content-Length");
    const totalLength = contentLength ? parseInt(contentLength, 10) : 0;
    let receivedLength = 0;
    const chunks: Uint8Array[] = [];

    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      receivedLength += value.length;

      if (totalLength > 0) {
        const percentage = ((receivedLength / totalLength) * 100).toFixed(2);
        process.stdout.write(`\rDownloading... ${percentage}%`);
      }
    }
    process.stdout.write("\n");

    const buffer = new Uint8Array(receivedLength);
    let position = 0;
    for (const chunk of chunks) {
      buffer.set(chunk, position);
      position += chunk.length;
    }

    this.log(`Caching resource to: ${cachePath}`);
    if (!existsSync(CACHE_DIR)) {
      mkdirSync(CACHE_DIR, { recursive: true });
    }
    writeFileSync(cachePath, Buffer.from(buffer));

    return buffer.buffer;
  }

  /**
   * Loads a resource from a buffer, file path, URL, or default URL.
   */
  private async _loadResource(
    source: string | ArrayBuffer | undefined,
    defaultUrl: string,
  ): Promise<ArrayBuffer> {
    if (source instanceof ArrayBuffer) {
      this.log("Loading resource from ArrayBuffer");
      return source;
    }

    if (typeof source === "string") {
      if (source.startsWith("http")) {
        return this._fetchAndCache(source);
      } else {
        const resolvedPath = path.resolve(process.cwd(), source);
        this.log(`Loading resource from path: ${resolvedPath}`);
        const buf = readFileSync(resolvedPath);
        return buf.buffer.slice(
          buf.byteOffset,
          buf.byteOffset + buf.byteLength,
        );
      }
    }

    return this._fetchAndCache(defaultUrl);
  }

  protected async initSessions(): Promise<void> {
    throw new Error(
      "Initialization is handled proactively in DocLayoutService. Call initialize() instead.",
    );
  }

  /**
   * Initializes the service by loading the ONNX model.
   * Must be called before {@link analyze}.
   */
  public async initialize(): Promise<void> {
    if (this.isInitialized()) {
      this.log("DocLayoutService is already initialized.");
      return;
    }

    try {
      this.log("Initializing DocLayoutService...");

      const modelBuffer = await this._loadResource(
        this.options.model?.model,
        `${MODEL_BASE_URL}/PP-DocLayoutV2.onnx`,
      );

      this.session = await ort.InferenceSession.create(
        new Uint8Array(modelBuffer),
        this.options.session!,
      );

      this.log(
        `ONNX model loaded successfully\n\tinput: ${this.session.inputNames}\n\toutput: ${this.session.outputNames}`,
      );

      // Release the buffer reference
      this.options.model!.model = undefined;
    } catch (error) {
      console.error("Failed to initialize DocLayoutService:", error);
      throw error;
    }
  }

  /** Checks if the service has been initialized with a model loaded. */
  public isInitialized(): boolean {
    return this.session !== null;
  }

  /**
   * Swap the ONNX model at runtime without recreating the service.
   *
   * @param model - New model as a file path, URL, or ArrayBuffer.
   */
  public async changeModel(model: ArrayBuffer | string): Promise<void> {
    this.log("Changing model...");
    const modelBuffer = await this._loadResource(
      model,
      `${MODEL_BASE_URL}/PP-DocLayoutV2.onnx`,
    );

    await this.session?.release();
    this.session = await ort.InferenceSession.create(
      new Uint8Array(modelBuffer),
      this.options.session!,
    );
    this.log("Model changed successfully.");
  }

  /**
   * Run layout analysis on an image.
   *
   * @param image - Source image as `ArrayBuffer` or `Canvas`.
   * @returns Layout analysis result with detected regions in reading order.
   */
  public override async analyze(
    image: ArrayBuffer | Canvas,
  ): Promise<DocLayoutResult | DocLayoutResultWithMasks> {
    if (!this.isInitialized()) {
      throw new Error(
        "DocLayoutService is not initialized. Call initialize() first.",
      );
    }
    return super.analyze(image as any);
  }

  /** Delete all locally cached ONNX model files. */
  public clearModelCache(): void {
    if (existsSync(CACHE_DIR)) {
      this.log(`Clearing model cache at: ${CACHE_DIR}`);
      rmSync(CACHE_DIR, { recursive: true, force: true });
      console.log(`[DocLayoutService] Model cache cleared: ${CACHE_DIR}`);
    } else {
      this.log("Cache directory does not exist, nothing to clear.");
    }
  }

  /** Release the ONNX session and free resources. */
  public async destroy(): Promise<void> {
    await this.session?.release();
    this.session = null;
  }
}

export default DocLayoutService;
