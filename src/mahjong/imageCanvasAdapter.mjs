import { createTileFingerprint } from "./imageRecognition.mjs";

export function createImagePreviewUrl(file) {
  ensureBrowserUrl();
  return URL.createObjectURL(file);
}

export function revokeImagePreviewUrl(url) {
  if (!url) return;
  ensureBrowserUrl();
  URL.revokeObjectURL(url);
}

export function loadImageElementFromFile(file) {
  ensureBrowserImage();
  const url = createImagePreviewUrl(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ imageElement: image, previewUrl: url });
    image.onerror = () => {
      revokeImagePreviewUrl(url);
      reject(new Error("浏览器无法解码该图片。"));
    };
    image.src = url;
  });
}

export function extractSlotImageData({ imageElement, slot, canvas } = {}) {
  ensureCanvasSupport(canvas);
  if (!imageElement) return { imageData: null, errors: ["imageElement is required."], warnings: [] };
  const sourceWidth = imageElement.naturalWidth || imageElement.width;
  const sourceHeight = imageElement.naturalHeight || imageElement.height;
  const x = Math.round(Number(slot?.x ?? 0));
  const y = Math.round(Number(slot?.y ?? 0));
  const width = Math.round(Number(slot?.width ?? 0));
  const height = Math.round(Number(slot?.height ?? 0));
  const errors = [];
  const warnings = [];
  if (width <= 0 || height <= 0) errors.push("slot width and height must be positive.");
  if (x < 0 || y < 0 || x + width > sourceWidth || y + height > sourceHeight) {
    errors.push("slot is outside image bounds.");
  }
  if (errors.length) return { imageData: null, errors, warnings };

  const workCanvas = canvas ?? document.createElement("canvas");
  workCanvas.width = width;
  workCanvas.height = height;
  const context = workCanvas.getContext("2d", { willReadFrequently: true });
  if (!context) return { imageData: null, errors: ["canvas 2D context is unavailable."], warnings };
  context.clearRect(0, 0, width, height);
  context.drawImage(imageElement, x, y, width, height, 0, 0, width, height);
  return {
    imageData: context.getImageData(0, 0, width, height),
    errors,
    warnings,
  };
}

export function createFingerprintFromSlot({
  imageElement,
  slot,
  canvas,
  targetWidth = 16,
  targetHeight = 24,
} = {}) {
  const extracted = extractSlotImageData({ imageElement, slot, canvas });
  if (extracted.errors.length) {
    return { fingerprint: [], errors: extracted.errors, warnings: extracted.warnings };
  }
  return {
    fingerprint: createTileFingerprint({
      pixels: extracted.imageData.data,
      width: extracted.imageData.width,
      height: extracted.imageData.height,
      targetWidth,
      targetHeight,
    }),
    errors: [],
    warnings: extracted.warnings,
  };
}

function ensureBrowserUrl() {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    throw new Error("URL.createObjectURL is unavailable in this environment.");
  }
}

function ensureBrowserImage() {
  if (typeof Image === "undefined") {
    throw new Error("Image element is unavailable in this environment.");
  }
  ensureBrowserUrl();
}

function ensureCanvasSupport(canvas) {
  if (canvas) return;
  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    throw new Error("Canvas is unavailable in this environment.");
  }
}
