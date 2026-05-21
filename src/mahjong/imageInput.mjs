import { countsFromIds, countTiles, tileIdFromShort } from "./tiles.mjs";
import { createEmptyTableState, normalizeTableState, validateTableState } from "./table.mjs";
import {
  IMAGE_INPUT_TARGETS,
  filledSlots,
  isValidImageInputTarget,
  validateAnnotatedSlots,
} from "./tileCorrection.mjs";

export const IMAGE_INPUT_SCHEMA_VERSION = 1;
export const DEFAULT_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const SUPPORTED_IMAGE_MIME_TYPES = Object.freeze(["image/png", "image/jpeg", "image/webp"]);

export function createImageInputState({
  id = createImageInputId(),
  createdAt = new Date().toISOString(),
  source = "file",
  fileName = "",
  imageMeta = {},
  slots = [],
  warnings = [],
  errors = [],
} = {}) {
  return {
    id,
    schemaVersion: IMAGE_INPUT_SCHEMA_VERSION,
    createdAt,
    source,
    fileName,
    imageMeta: normalizeImageMeta(imageMeta),
    slots: cloneSlots(slots),
    warnings: [...warnings],
    errors: [...errors],
  };
}

export function validateImageFileMeta(fileMeta = {}, options = {}) {
  const maxSizeBytes = options.maxSizeBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  const meta = normalizeImageMeta(fileMeta);
  const errors = [];
  const warnings = [];

  if (!SUPPORTED_IMAGE_MIME_TYPES.includes(meta.mimeType)) {
    errors.push("仅支持 PNG、JPEG 或 WebP 图片。");
  }

  if (!Number.isFinite(meta.sizeBytes) || meta.sizeBytes < 0) {
    errors.push("图片大小无效。");
  } else if (meta.sizeBytes > maxSizeBytes) {
    errors.push(`图片不能超过 ${Math.round(maxSizeBytes / 1024 / 1024)}MB。`);
  }

  if (!Number.isFinite(meta.width) || !Number.isFinite(meta.height) || meta.width <= 0 || meta.height <= 0) {
    errors.push("图片宽高必须为正数。");
  } else if (meta.width < 200 || meta.height < 100) {
    warnings.push("图片尺寸较小，牌面可能不易校正。");
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    imageMeta: meta,
  };
}

export function generateLinearTileSlots({
  imageWidth,
  imageHeight,
  count,
  startX = 0,
  startY = 0,
  tileWidth = 48,
  tileHeight = 72,
  gap = 4,
  target = "concealedHand",
} = {}) {
  const errors = [];
  const warnings = [];
  const slotCount = Number(count);
  const width = Number(imageWidth);
  const height = Number(imageHeight);
  const x = Number(startX);
  const y = Number(startY);
  const itemWidth = Number(tileWidth);
  const itemHeight = Number(tileHeight);
  const itemGap = Number(gap);

  if (!Number.isInteger(slotCount) || slotCount < 1 || slotCount > 18) {
    errors.push("牌槽数量必须在 1 到 18 之间。");
  }
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    errors.push("图片宽高无效。");
  }
  if (!Number.isFinite(itemWidth) || !Number.isFinite(itemHeight) || itemWidth <= 0 || itemHeight <= 0) {
    errors.push("牌槽宽高必须为正数。");
  }
  if (!isValidImageInputTarget(target)) {
    errors.push(`目标区域无效：${target}`);
  }

  if (errors.length) {
    return { slots: [], errors, warnings };
  }

  const slots = Array.from({ length: slotCount }, (_, index) => {
    const slotX = Math.round(x + index * (itemWidth + itemGap));
    const slotY = Math.round(y);
    if (slotX < 0 || slotY < 0 || slotX + itemWidth > width || slotY + itemHeight > height) {
      warnings.push(`第 ${index + 1} 个牌槽超出图片边界。`);
    }
    return {
      id: `slot-${Date.now().toString(36)}-${index + 1}`,
      x: slotX,
      y: slotY,
      width: Math.round(itemWidth),
      height: Math.round(itemHeight),
      tile: "",
      confidence: null,
      source: "template",
      target,
    };
  });

  return { slots, errors, warnings };
}

export function applyImageInputToGameState({
  imageInput,
  currentState = {},
  mode = "replace",
} = {}) {
  const errors = [];
  const warnings = [];
  const applyMode = mode === "merge" ? "merge" : "replace";
  const validation = validateAnnotatedSlots(imageInput?.slots ?? []);
  errors.push(...validation.errors);
  warnings.push(...validation.warnings);
  if (!validation.normalizedSlots.length) {
    errors.push("没有可应用的牌槽。");
  }
  if (validation.normalizedSlots.length && !filledSlots(validation.normalizedSlots).length) {
    errors.push("所有牌槽都尚未填写牌面。");
  }
  if (errors.length) {
    return {
      nextState: null,
      appliedCounts: {},
      errors,
      warnings,
    };
  }

  const nextState = {
    concealedHand: Array.isArray(currentState.concealedHand) && currentState.concealedHand.length === 34
      ? [...currentState.concealedHand]
      : countsFromIds(currentState.concealedHand ?? []),
    selfMelds: clonePlain(currentState.selfMelds ?? []),
    tableState: normalizeTableState(currentState.tableState ?? createEmptyTableState()),
  };
  const appliedCounts = {};
  const grouped = groupSlotsByTarget(filledSlots(validation.normalizedSlots));

  for (const [target, slots] of Object.entries(grouped)) {
    if (target.endsWith("Melds")) {
      warnings.push(`${target} 已预留给副露图片录入；当前 Beta 请在副露区手动添加。`);
      continue;
    }
    const tileIds = slots.map((slot) => tileIdFromShort(slot.tile));
    applyTileTarget(nextState, target, tileIds, applyMode);
    appliedCounts[target] = tileIds.length;
  }

  const tableValidation = validateTableState(nextState.concealedHand, nextState.tableState);
  if (!tableValidation.isValid) {
    errors.push(...tableValidation.errors);
  }

  const handCount = countTiles(nextState.concealedHand);
  if ((appliedCounts.concealedHand ?? 0) > 0 && handCount !== 13 && handCount !== 14) {
    warnings.push(`当前暗手为 ${handCount} 张，通常需要 13 或 14 张后再计算。`);
  }

  return {
    nextState: errors.length ? null : nextState,
    appliedCounts,
    errors,
    warnings,
  };
}

export function serializeImageInputForReview(imageInput) {
  if (!imageInput) return null;
  const { slots = [], fileName = "", imageMeta = {}, id = "", schemaVersion = IMAGE_INPUT_SCHEMA_VERSION, createdAt = "" } = imageInput;
  return {
    id,
    schemaVersion,
    createdAt,
    fileName,
    imageMeta,
    slots: slots.map(({ id: slotId, x, y, width, height, tile, target, source }) => ({
      id: slotId,
      x,
      y,
      width,
      height,
      tile,
      target,
      source,
    })),
  };
}

function applyTileTarget(nextState, target, tileIds, mode) {
  if (target === "concealedHand") {
    const incoming = countsFromIds(tileIds);
    nextState.concealedHand = mode === "replace"
      ? incoming
      : mergeCounts(nextState.concealedHand, incoming);
    return;
  }

  const targetRef = getDiscardTarget(nextState.tableState, target);
  if (!targetRef) return;
  if (mode === "replace") {
    targetRef.splice(0, targetRef.length, ...tileIds);
  } else {
    targetRef.push(...tileIds);
  }
}

function getDiscardTarget(tableState, target) {
  if (target === "myDiscards") return tableState.myDiscards;
  const opponentId = target.replace("Discards", "");
  const opponent = tableState.opponents.find((item) => item.id === opponentId);
  return opponent?.discards ?? null;
}

function groupSlotsByTarget(slots) {
  return slots.reduce((grouped, slot) => {
    const target = IMAGE_INPUT_TARGETS.includes(slot.target) ? slot.target : "concealedHand";
    grouped[target] = grouped[target] ?? [];
    grouped[target].push(slot);
    return grouped;
  }, {});
}

function mergeCounts(left, right) {
  return left.map((count, index) => count + right[index]);
}

function normalizeImageMeta(meta = {}) {
  return {
    width: Number(meta.width ?? 0),
    height: Number(meta.height ?? 0),
    mimeType: String(meta.mimeType ?? ""),
    sizeBytes: Number(meta.sizeBytes ?? 0),
  };
}

function createImageInputId() {
  return `image-input-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function cloneSlots(slots) {
  return Array.isArray(slots) ? slots.map((slot) => ({ ...slot })) : [];
}

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}
