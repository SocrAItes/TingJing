import { TILE_TYPES, tileIdFromShort, tileShort } from "./tiles.mjs";
import { setSlotTile, validateAnnotatedSlots } from "./tileCorrection.mjs";

export const DEFAULT_FINGERPRINT_WIDTH = 16;
export const DEFAULT_FINGERPRINT_HEIGHT = 24;

export const defaultRecognitionThresholds = Object.freeze({
  highConfidence: 0.82,
  mediumConfidence: 0.68,
});

export function normalizePixelVector({
  pixels,
  width,
  height,
  targetWidth = DEFAULT_FINGERPRINT_WIDTH,
  targetHeight = DEFAULT_FINGERPRINT_HEIGHT,
} = {}) {
  validatePixelInput({ pixels, width, height, targetWidth, targetHeight });
  const source = Array.from(pixels);
  const sourcePixelCount = width * height;
  const channels = source.length >= sourcePixelCount * 4 ? 4 : 1;
  const resized = [];

  for (let ty = 0; ty < targetHeight; ty += 1) {
    for (let tx = 0; tx < targetWidth; tx += 1) {
      const xStart = Math.floor((tx * width) / targetWidth);
      const xEnd = Math.max(xStart + 1, Math.ceil(((tx + 1) * width) / targetWidth));
      const yStart = Math.floor((ty * height) / targetHeight);
      const yEnd = Math.max(yStart + 1, Math.ceil(((ty + 1) * height) / targetHeight));
      let sum = 0;
      let count = 0;
      for (let sy = yStart; sy < yEnd && sy < height; sy += 1) {
        for (let sx = xStart; sx < xEnd && sx < width; sx += 1) {
          sum += readPixel(source, sy * width + sx, channels);
          count += 1;
        }
      }
      resized.push(sum / Math.max(1, count));
    }
  }

  const mean = resized.reduce((sum, value) => sum + value, 0) / resized.length;
  const variance = resized.reduce((sum, value) => sum + (value - mean) ** 2, 0) / resized.length;
  const std = Math.sqrt(variance);
  if (std < 1e-8) {
    return resized.map(() => 0);
  }
  return resized.map((value) => roundNumber((value - mean) / std));
}

export function createTileFingerprint({
  pixels,
  width,
  height,
  targetWidth = DEFAULT_FINGERPRINT_WIDTH,
  targetHeight = DEFAULT_FINGERPRINT_HEIGHT,
} = {}) {
  return normalizePixelVector({ pixels, width, height, targetWidth, targetHeight });
}

export function compareFingerprints(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0;
  if (arraysEqual(a, b)) return 1;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < a.length; index += 1) {
    const left = Number(a[index]);
    const right = Number(b[index]);
    if (!Number.isFinite(left) || !Number.isFinite(right)) return 0;
    dot += left * right;
    leftNorm += left * left;
    rightNorm += right * right;
  }
  if (leftNorm < 1e-12 || rightNorm < 1e-12) return 0;
  const cosine = dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
  return clamp(roundNumber((cosine + 1) / 2), 0, 1);
}

export function rankTemplateMatches({ fingerprint, templates = [], limit = 5 } = {}) {
  if (!Array.isArray(fingerprint) || !fingerprint.length) return [];
  return templates
    .filter((template) => Array.isArray(template?.fingerprint) && template.fingerprint.length === fingerprint.length)
    .map((template) => {
      const tileId = tileIdFromShort(template.tile);
      const confidence = compareFingerprints(fingerprint, template.fingerprint);
      return {
        tile: tileShort(tileId),
        label: TILE_TYPES[tileId].label,
        confidence,
        templateId: template.id,
      };
    })
    .sort((left, right) => right.confidence - left.confidence)
    .slice(0, limit);
}

export function classifyFingerprint({
  fingerprint,
  templates = [],
  thresholds = defaultRecognitionThresholds,
  limit = 5,
} = {}) {
  const candidates = rankTemplateMatches({ fingerprint, templates, limit });
  if (!candidates.length) {
    return {
      bestTile: null,
      confidence: 0,
      confidenceLevel: "none",
      candidates: [],
      needsReview: true,
      explanation: "当前没有可用模板，请先手动校正几张牌并加入模板库。",
      warnings: ["当前没有本地模板，请先手动校正几张牌并加入模板库。"],
    };
  }

  const best = candidates[0];
  const level = confidenceLevel(best.confidence, thresholds);
  return {
    bestTile: best.tile,
    confidence: best.confidence,
    confidenceLevel: level,
    candidates,
    needsReview: level !== "high",
    explanation: `与 ${best.label} 模板相似度 ${best.confidence.toFixed(2)}，${confidenceLevelLabel(level)}。`,
    warnings: [],
  };
}

export function classifySlots({
  slots = [],
  fingerprintsBySlotId = {},
  templates = [],
  thresholds = defaultRecognitionThresholds,
} = {}) {
  const warnings = [];
  if (!templates.length) warnings.push("当前没有本地模板，请先手动校正几张牌并加入模板库。");
  const results = slots.map((slot) => {
    const fingerprint = fingerprintsBySlotId[slot.id];
    if (!Array.isArray(fingerprint)) {
      return {
        slotId: slot.id,
        bestTile: null,
        confidence: 0,
        confidenceLevel: "none",
        candidates: [],
        needsReview: true,
        explanation: "该牌槽还没有可识别的 fingerprint。",
      };
    }
    const classified = classifyFingerprint({ fingerprint, templates, thresholds });
    return {
      slotId: slot.id,
      ...classified,
    };
  });
  return { results, warnings };
}

export function applyRecognitionResultsToSlots({
  slots = [],
  recognitionResults = [],
  mode = "highOnly",
} = {}) {
  let nextSlots = slots.map((slot) => ({ ...slot }));
  const errors = [];
  const warnings = [];
  let appliedCount = 0;
  const bySlot = new Map(recognitionResults.map((result) => [result.slotId, result]));

  nextSlots = nextSlots.map((slot) => {
    const result = bySlot.get(slot.id);
    const canApply =
      result?.bestTile &&
      (mode === "allConfirmed" ? result.confidenceLevel !== "none" : result.confidenceLevel === "high");
    if (!canApply) return slot;
    const update = setSlotTile([slot], slot.id, result.bestTile);
    if (update.errors.length) {
      errors.push(...update.errors);
      return slot;
    }
    appliedCount += 1;
    return {
      ...update.slots[0],
      confidence: result.confidence,
      recognition: {
        confidence: result.confidence,
        confidenceLevel: result.confidenceLevel,
        candidates: result.candidates,
        needsReview: result.needsReview,
      },
      source: "recognition",
    };
  });

  const validation = validateAnnotatedSlots(nextSlots);
  errors.push(...validation.errors);
  warnings.push(...validation.warnings);
  return {
    slots: nextSlots,
    appliedCount,
    errors,
    warnings,
  };
}

function validatePixelInput({ pixels, width, height, targetWidth, targetHeight }) {
  if (!pixels || typeof pixels.length !== "number") throw new TypeError("pixels is required.");
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError("width and height must be positive integers.");
  }
  if (!Number.isInteger(targetWidth) || !Number.isInteger(targetHeight) || targetWidth <= 0 || targetHeight <= 0) {
    throw new RangeError("targetWidth and targetHeight must be positive integers.");
  }
  const pixelCount = width * height;
  if (pixels.length < pixelCount && pixels.length < pixelCount * 4) {
    throw new RangeError("pixels length does not match width and height.");
  }
}

function readPixel(pixels, pixelIndex, channels) {
  if (channels === 4) {
    const offset = pixelIndex * 4;
    return normalizePixelValue((Number(pixels[offset]) + Number(pixels[offset + 1]) + Number(pixels[offset + 2])) / 3);
  }
  return normalizePixelValue(Number(pixels[pixelIndex]));
}

function normalizePixelValue(value) {
  if (!Number.isFinite(value)) return 0;
  return value > 1 ? value / 255 : value;
}

function confidenceLevel(confidence, thresholds) {
  if (confidence >= thresholds.highConfidence) return "high";
  if (confidence >= thresholds.mediumConfidence) return "medium";
  if (confidence > 0) return "low";
  return "none";
}

function confidenceLevelLabel(level) {
  return {
    high: "高置信度",
    medium: "中置信度，需要确认",
    low: "低置信度，请手动选择",
    none: "没有可用匹配",
  }[level] ?? "未知置信度";
}

function arraysEqual(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function roundNumber(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}
