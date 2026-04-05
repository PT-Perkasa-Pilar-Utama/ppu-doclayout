import * as ort from "onnxruntime-web";
import type { CanvasLike } from "ppu-ocv/web";

import { BaseDocLayoutService } from "../core/base-doclayout.service.js";
import { MODEL_BASE_URL } from "../constants.js";
import type {
  DocLayoutOptions,
  DocLayoutResult,
  DocLayoutResultWithMasks,
} from "../interface.js";
import { WebPlatformProvider } from "./platform.web.js";

const DEFAULT_WEB_SESSION_OPTIONS: Record<string, unknown> = {
  executionProviders: ["wasm"],
  graphOptimizationLevel: "all",
};

/**
 * Document layout analysis service for Web/Browser environments.
 *
 * Uses onnxruntime-web (WebAssembly) to run PP-DocLayout models
 * directly inside the browser.
 *
 * @example
 * ```ts
 * import { DocLayoutService } from "ppu-doclayout/web";
 *
 * const service = new DocLayoutService();
 * await service.initialize();
 * const result = await service.analyze(imageBuffer);
 * console.log(result.boxes);
 * await service.destroy();
 * ```
 */
export class DocLayoutService extends BaseDocLayoutService {
  public constructor(options?: DocLayoutOptions) {
    super(new WebPlatformProvider(), options);

    if (
      this.options.session === undefined ||
      Object.keys(this.options.session).length === 0
    ) {
      this.options.session =
        DEFAULT_WEB_SESSION_OPTIONS as DocLayoutOptions["session"];
    }
  }

  protected async initSessions(): Promise<void> {
    throw new Error(
      "Initialization is handled proactively in DocLayoutService. Call initialize() instead.",
    );
  }

  /**
   * Loads a resource from a URL or ArrayBuffer.
   */
  private async _loadResource(
    source: string | ArrayBuffer | undefined,
    defaultUrl: string,
  ): Promise<ArrayBuffer> {
    if (source instanceof ArrayBuffer) {
      this.log("Loading resource from ArrayBuffer");
      return source;
    }

    const sourceUrl = typeof source === "string" ? source : defaultUrl;
    this.log(`Fetching resource from URL: ${sourceUrl}`);

    const response = await fetch(sourceUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch resource from ${sourceUrl}`);
    }

    return response.arrayBuffer();
  }

  /**
   * Initialize the service by loading the ONNX model.
   * Must be called before {@link analyze}.
   */
  public async initialize(): Promise<void> {
    try {
      this.log("Initializing DocLayoutService (Web)...");

      const modelBuffer = await this._loadResource(
        this.options.model?.model,
        `${MODEL_BASE_URL}/PP-DocLayoutV2.onnx`,
      );

      this.session = await ort.InferenceSession.create(
        new Uint8Array(modelBuffer),
        this.options.session as ort.InferenceSession.SessionOptions,
      );

      this.log(
        `ONNX model loaded successfully\n\tinput: ${this.session.inputNames}\n\toutput: ${this.session.outputNames}`,
      );

      this.options.model!.model = undefined;
    } catch (error) {
      console.error("Failed to initialize DocLayoutService Web:", error);
      throw error;
    }
  }

  /** Checks if the service has been initialized. */
  public isInitialized(): boolean {
    return this.session !== null;
  }

  /**
   * Swap the ONNX model at runtime.
   *
   * @param model - New model as a URL string or ArrayBuffer.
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
      this.options.session as ort.InferenceSession.SessionOptions,
    );
    this.log("Model changed successfully.");
  }

  /**
   * Run layout analysis on an image.
   *
   * @param image - Source image as `ArrayBuffer` or `CanvasLike`.
   * @returns Layout analysis result with detected regions in reading order.
   */
  public override async analyze(
    image: ArrayBuffer | CanvasLike,
  ): Promise<DocLayoutResult | DocLayoutResultWithMasks> {
    if (!this.isInitialized()) {
      throw new Error(
        "Service not initialized. Call initialize() before analyze().",
      );
    }
    return super.analyze(image as any);
  }

  /** Release the ONNX session and free resources. */
  public async destroy(): Promise<void> {
    await this.session?.release();
    this.session = null;
  }
}

export default DocLayoutService;
