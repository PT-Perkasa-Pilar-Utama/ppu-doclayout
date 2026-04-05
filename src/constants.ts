import type {
  DebuggingOptions,
  DetectionOptions,
  DocLayoutOptions,
  SessionOptions,
} from "./interface.js";

/** All 25 document layout region labels supported by PP-DocLayout models. */
export const LABELS: string[] = [
  "abstract",
  "algorithm",
  "aside_text",
  "chart",
  "content",
  "display_formula",
  "doc_title",
  "figure_title",
  "footer",
  "footer_image",
  "footnote",
  "formula_number",
  "header",
  "header_image",
  "image",
  "inline_formula",
  "number",
  "paragraph_title",
  "reference",
  "reference_content",
  "seal",
  "table",
  "text",
  "vertical_text",
  "vision_footnote",
];

/** Base URL for downloading default PP-DocLayout models from GitHub. */
export const MODEL_BASE_URL =
  "https://media.githubusercontent.com/media/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main/layout";

/** Fixed model input dimension (both width and height). */
export const MODEL_INPUT_SIZE = 800;

/** Default debugging options. */
export const DEFAULT_DEBUGGING_OPTIONS: DebuggingOptions = {
  verbose: false,
  debug: false,
  debugFolder: "out",
};

/** Default detection/analysis options. */
export const DEFAULT_DETECTION_OPTIONS: DetectionOptions = {
  threshold: 0.5,
  modelInputSize: MODEL_INPUT_SIZE,
  includeMasks: false,
};

/** Default ONNX Runtime session options. */
export const DEFAULT_SESSION_OPTIONS: SessionOptions = {
  executionProviders: ["cpu"],
  graphOptimizationLevel: "all",
  enableCpuMemArena: true,
  enableMemPattern: true,
  executionMode: "sequential",
  interOpNumThreads: 0,
  intraOpNumThreads: 0,
};

/** Default combined options used when no custom config is provided. */
export const DEFAULT_DOCLAYOUT_OPTIONS: DocLayoutOptions = {
  model: {},
  detection: DEFAULT_DETECTION_OPTIONS,
  debugging: DEFAULT_DEBUGGING_OPTIONS,
  session: DEFAULT_SESSION_OPTIONS,
};
