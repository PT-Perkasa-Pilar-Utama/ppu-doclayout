import type { InferenceSession } from "onnxruntime-common";
import { DEFAULT_DOCLAYOUT_OPTIONS, LABELS } from "../constants.js";
import type {
  DocLayoutOptions,
  DocLayoutResult,
  DocLayoutResultWithMasks,
  LayoutBox,
} from "../interface.js";
import { deepMerge } from "../utils.js";
import type { CoreCanvas, PlatformProvider } from "./platform.js";

/**
 * Abstract base class for platform-agnostic document layout analysis.
 *
 * Concrete implementations (`DocLayoutService` for Node/Web) extend this
 * class and provide a {@link PlatformProvider}.
 */
export abstract class BaseDocLayoutService {
  protected options: DocLayoutOptions = DEFAULT_DOCLAYOUT_OPTIONS;
  protected session: InferenceSession | null = null;
  protected readonly platform: PlatformProvider;

  public constructor(platform: PlatformProvider, options?: DocLayoutOptions) {
    this.platform = platform;
    this.options = deepMerge(
      {},
      DEFAULT_DOCLAYOUT_OPTIONS as unknown as Record<string, unknown>,
      options as unknown as Record<string, unknown>,
    ) as unknown as DocLayoutOptions;
    this.options.session =
      this.options.session || DEFAULT_DOCLAYOUT_OPTIONS.session;
  }

  protected log(message: string): void {
    if (this.options.debugging?.verbose) {
      console.log(`[DocLayoutService] ${message}`);
    }
  }

  protected abstract initSessions(): Promise<void>;

  /**
   * Run layout analysis on an image.
   *
   * The model outputs regions in reading order, preserving the document's
   * natural reading structure.
   *
   * @param image - The source image as an `ArrayBuffer` or platform canvas.
   * @returns Layout analysis result with detected regions in reading order.
   */
  public async analyze(
    image: ArrayBuffer | CoreCanvas,
  ): Promise<DocLayoutResult | DocLayoutResultWithMasks> {
    if (!this.session) {
      await this.initSessions();
    }

    try {
      const canvasToProcess = this.platform.isCanvas(image)
        ? image
        : await this.prepareCanvas(image);

      const { width: originalWidth, height: originalHeight } = canvasToProcess;

      const inputSize = this.options.detection?.modelInputSize || 800;
      const threshold = this.options.detection?.threshold ?? 0.5;

      // Preprocess: resize → normalize → CHW tensor
      const imageTensor = this.preprocess(canvasToProcess, inputSize);

      // Build model inputs
      const imShapeData = new Float32Array([inputSize, inputSize]);
      const scaleFactorData = new Float32Array([
        inputSize / originalHeight,
        inputSize / originalWidth,
      ]);

      const imageTensorOrt = new this.platform.ort.Tensor(
        "float32",
        imageTensor,
        [1, 3, inputSize, inputSize],
      );
      const imShapeTensor = new this.platform.ort.Tensor(
        "float32",
        imShapeData,
        [1, 2],
      );
      const scaleFactorTensor = new this.platform.ort.Tensor(
        "float32",
        scaleFactorData,
        [1, 2],
      );

      this.log(
        `Preprocessed: original(${originalWidth}×${originalHeight}) → model(${inputSize}×${inputSize})`,
      );

      try {
        // Run inference
        this.log("Running layout analysis inference...");
        const feeds: Record<string, typeof imageTensorOrt> = {
          image: imageTensorOrt,
          im_shape: imShapeTensor,
          scale_factor: scaleFactorTensor,
        };

        const results = await this.session!.run(feeds);
        this.log("Inference complete!");

        // Parse outputs
        const outputNames = this.session!.outputNames;
        const boxesTensor = results[outputNames[0]!];

        if (!boxesTensor) {
          this.log("No output tensor found");
          return { boxes: [] };
        }

        const boxesData = boxesTensor.data as Float32Array;
        const boxesDims = boxesTensor.dims;
        const numBoxes = boxesDims[0] as number;
        const numCols = boxesDims[1] as number;

        // Auto-detect V2 (8 cols) vs V3 (7 cols)
        const isV3 = numCols === 7;
        this.log(
          `Model output: ${numBoxes} regions, ${numCols} cols (${isV3 ? "V3" : "V2"})`,
        );

        // Parse boxes
        const boxes = this.postprocess(boxesData, numBoxes, numCols, threshold);
        this.log(`${boxes.length} regions above threshold ${threshold}`);

        // Save debug annotated image if debug mode is enabled
        if (
          this.options.debugging?.debug &&
          this.options.debugging.debugFolder
        ) {
          await this.debugAnnotatedImage(canvasToProcess, boxes);
        }

        // Handle V3 masks
        if (
          isV3 &&
          this.options.detection?.includeMasks &&
          outputNames.length >= 3
        ) {
          const masksTensor = results[outputNames[2]!];
          if (masksTensor) {
            const masksData = masksTensor.data as Int32Array;
            const masks = this.extractMasks(
              masksData,
              boxes,
              numBoxes,
              numCols,
              boxesData,
              threshold,
            );
            return { boxes, masks } satisfies DocLayoutResultWithMasks;
          }
        }

        return { boxes } satisfies DocLayoutResult;
      } finally {
        imageTensorOrt.dispose();
        imShapeTensor.dispose();
        scaleFactorTensor.dispose();
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      console.error("analyze: error", message);
      throw e;
    }
  }

  /** Prepare a canvas from an ArrayBuffer image. */
  private async prepareCanvas(buffer: ArrayBuffer): Promise<CoreCanvas> {
    // Decode the image into a canvas using platform-specific APIs
    // For Node: use ppu-ocv's CanvasProcessor
    // For Web: create an Image element and draw to canvas
    const { CanvasProcessor } = await import("ppu-ocv/canvas");
    return (await CanvasProcessor.prepareCanvas(buffer)) as CoreCanvas;
  }

  /**
   * Resize, normalize, and convert image to CHW float32 tensor.
   */
  private preprocess(canvas: CoreCanvas, inputSize: number): Float32Array {
    // Create a temporary canvas at model input size
    const resizedCanvas = this.platform.createCanvas(inputSize, inputSize);
    const resizedCtx = resizedCanvas.getContext("2d");
    resizedCtx.drawImage(canvas, 0, 0, inputSize, inputSize);

    const imageData = resizedCtx.getImageData(0, 0, inputSize, inputSize);
    const rgbaData = imageData.data;

    // Normalize (÷255) and transpose to CHW layout
    const tensorSize = 3 * inputSize * inputSize;
    const tensor = new Float32Array(tensorSize);
    const planeSize = inputSize * inputSize;

    for (let i = 0; i < planeSize; i++) {
      const rgbaIdx = i * 4;
      tensor[i] = rgbaData[rgbaIdx]! / 255.0; // R → channel 0
      tensor[planeSize + i] = rgbaData[rgbaIdx + 1]! / 255.0; // G → channel 1
      tensor[2 * planeSize + i] = rgbaData[rgbaIdx + 2]! / 255.0; // B → channel 2
    }

    return tensor;
  }

  /**
   * Parse raw model output into LayoutBox array sorted by reading order.
   *
   * V2 boxes: [cls_id, score, x1, y1, x2, y2, reading_order, ?]
   * V3 boxes: [cls_id, score, x1, y1, x2, y2, reading_order]
   *
   * Column 6 contains the model's baked-in reading order index.
   * After sorting, cross-class NMS removes overlapping duplicate detections.
   */
  private postprocess(
    data: Float32Array,
    numBoxes: number,
    numCols: number,
    threshold: number,
  ): LayoutBox[] {
    const boxes: { box: LayoutBox; readingOrder: number }[] = [];

    for (let i = 0; i < numBoxes; i++) {
      const offset = i * numCols;
      const clsId = data[offset]!;
      const score = data[offset + 1]!;
      const x1 = data[offset + 2]!;
      const y1 = data[offset + 3]!;
      const x2 = data[offset + 4]!;
      const y2 = data[offset + 5]!;
      const readingOrder = data[offset + 6] ?? 0;

      if (score < threshold) continue;

      const labelIndex = Math.round(clsId);
      boxes.push({
        readingOrder,
        box: {
          label: LABELS[labelIndex] || `unknown_${labelIndex}`,
          labelIndex,
          score: Math.round(score * 10000) / 10000,
          box: [
            Math.round(x1 * 10) / 10,
            Math.round(y1 * 10) / 10,
            Math.round(x2 * 10) / 10,
            Math.round(y2 * 10) / 10,
          ],
        },
      });
    }

    // Sort by reading order index baked into the model output
    boxes.sort((a, b) => a.readingOrder - b.readingOrder);

    const sorted = boxes.map((b) => b.box);

    // 1. Merge same-label boxes where one is contained inside another
    const merged = this.mergeSameLabelContained(sorted);

    // 2. Cross-class NMS: suppress near-duplicate overlapping boxes
    return this.applyCrossClassNMS(merged);
  }

  /**
   * Merge same-label contained boxes.
   *
   * When two boxes share the same label and one is largely contained inside
   * the other (IoMin > 0.6), the inner box is dropped since the outer box
   * already covers that content.
   */
  private mergeSameLabelContained(
    boxes: LayoutBox[],
    iominThreshold = 0.6,
  ): LayoutBox[] {
    const suppressed = new Set<number>();

    for (let i = 0; i < boxes.length; i++) {
      if (suppressed.has(i)) continue;

      for (let j = i + 1; j < boxes.length; j++) {
        if (suppressed.has(j)) continue;
        if (boxes[i]!.label !== boxes[j]!.label) continue;

        const iomin = this.computeIoMin(boxes[i]!.box, boxes[j]!.box);
        if (iomin > iominThreshold) {
          // Suppress the smaller box
          const areaI =
            (boxes[i]!.box[2] - boxes[i]!.box[0]) *
            (boxes[i]!.box[3] - boxes[i]!.box[1]);
          const areaJ =
            (boxes[j]!.box[2] - boxes[j]!.box[0]) *
            (boxes[j]!.box[3] - boxes[j]!.box[1]);
          suppressed.add(areaI >= areaJ ? j : i);
        }
      }
    }

    return boxes.filter((_, i) => !suppressed.has(i));
  }

  /**
   * Cross-class Non-Maximum Suppression using IoU.
   *
   * Suppresses near-duplicate boxes (same spatial region, different labels).
   * A high IoU threshold (0.8) ensures only true duplicates are removed.
   */
  private applyCrossClassNMS(
    boxes: LayoutBox[],
    iouThreshold = 0.8,
  ): LayoutBox[] {
    const kept: LayoutBox[] = [];
    const suppressed = new Set<number>();

    for (let i = 0; i < boxes.length; i++) {
      if (suppressed.has(i)) continue;

      kept.push(boxes[i]!);

      for (let j = i + 1; j < boxes.length; j++) {
        if (suppressed.has(j)) continue;
        if (this.computeIoU(boxes[i]!.box, boxes[j]!.box) > iouThreshold) {
          suppressed.add(j);
        }
      }
    }

    return kept;
  }

  /** Intersection over Union between two [x1, y1, x2, y2] boxes. */
  private computeIoU(
    a: [number, number, number, number],
    b: [number, number, number, number],
  ): number {
    const x1 = Math.max(a[0], b[0]);
    const y1 = Math.max(a[1], b[1]);
    const x2 = Math.min(a[2], b[2]);
    const y2 = Math.min(a[3], b[3]);

    const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    if (intersection === 0) return 0;

    const areaA = (a[2] - a[0]) * (a[3] - a[1]);
    const areaB = (b[2] - b[0]) * (b[3] - b[1]);

    return intersection / (areaA + areaB - intersection);
  }

  /** Intersection over Minimum area — detects containment. */
  private computeIoMin(
    a: [number, number, number, number],
    b: [number, number, number, number],
  ): number {
    const x1 = Math.max(a[0], b[0]);
    const y1 = Math.max(a[1], b[1]);
    const x2 = Math.min(a[2], b[2]);
    const y2 = Math.min(a[3], b[3]);

    const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    if (intersection === 0) return 0;

    const areaA = (a[2] - a[0]) * (a[3] - a[1]);
    const areaB = (b[2] - b[0]) * (b[3] - b[1]);

    return intersection / Math.min(areaA, areaB);
  }

  /**
   * Extract per-region masks from V3 output, filtered by threshold.
   */
  private extractMasks(
    masksData: Int32Array,
    filteredBoxes: LayoutBox[],
    numBoxes: number,
    numCols: number,
    boxesData: Float32Array,
    threshold: number,
  ): Int32Array[] {
    const maskSize = 200 * 200;
    const masks: Int32Array[] = [];

    // Map filtered boxes back to their original indices
    let filteredIdx = 0;
    for (let i = 0; i < numBoxes && filteredIdx < filteredBoxes.length; i++) {
      const offset = i * numCols;
      const score = boxesData[offset + 1]!;

      if (score < threshold) continue;

      const maskStart = i * maskSize;
      masks.push(masksData.slice(maskStart, maskStart + maskSize));
      filteredIdx++;
    }

    return masks;
  }

  /**
   * Draw annotated bounding boxes on the original image and save to disk.
   */
  private async debugAnnotatedImage(
    canvas: CoreCanvas,
    boxes: LayoutBox[],
  ): Promise<void> {
    const debugCanvas = this.platform.createCanvas(canvas.width, canvas.height);
    const ctx = debugCanvas.getContext("2d");
    ctx.drawImage(canvas, 0, 0);

    const lineWidth = Math.max(2, Math.floor(canvas.width / 500));
    ctx.lineWidth = lineWidth;

    for (let i = 0; i < boxes.length; i++) {
      const item = boxes[i]!;
      const [x1, y1, x2, y2] = item.box;
      const w = x2 - x1;
      const h = y2 - y1;

      // Distinct color per label class
      const hue = Math.round((item.labelIndex / LABELS.length) * 360);
      const color = `hsl(${hue}, 85%, 55%)`;

      // Draw box
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.rect(x1, y1, w, h);
      ctx.stroke();

      // Draw label background + text
      const labelText = `${i + 1} ${item.label} ${item.score.toFixed(2)}`;
      const fontSize = Math.max(10, lineWidth * 6);
      ctx.font = `bold ${fontSize}px sans-serif`;
      const textMetrics = ctx.measureText(labelText);
      const labelH = fontSize + 4;
      const labelW = textMetrics.width + 8;

      ctx.fillStyle = color;
      ctx.fillRect(x1, y1 - labelH, labelW, labelH);

      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "top";
      ctx.fillText(labelText, x1 + 4, y1 - labelH + 2);
    }

    const dir = this.options.debugging!.debugFolder!;
    await this.platform.saveDebugImage(debugCanvas, "layout-debug", dir);
    this.log(`Debug image saved to: ${dir}/layout-debug`);
  }
}
