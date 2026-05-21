import { TILE_TYPES, tileIdFromShort, tileShort } from "./tiles.mjs";

export const IMAGE_INPUT_TARGETS = Object.freeze([
  "concealedHand",
  "myDiscards",
  "leftDiscards",
  "oppositeDiscards",
  "rightDiscards",
  "selfMelds",
  "leftMelds",
  "oppositeMelds",
  "rightMelds",
]);

const TARGET_SET = new Set(IMAGE_INPUT_TARGETS);

export function isValidImageInputTarget(target) {
  return TARGET_SET.has(target);
}

export function normalizeTileCode(tileCode) {
  const id = tileIdFromShort(tileCode);
  return tileShort(id);
}

export function validateTileCode(tileCode) {
  try {
    const id = tileIdFromShort(tileCode);
    return {
      isValid: true,
      tileId: id,
      tileCode: tileShort(id),
      label: TILE_TYPES[id].label,
      errors: [],
    };
  } catch {
    return {
      isValid: false,
      tileId: null,
      tileCode: null,
      label: "",
      errors: [`无效牌面：${tileCode}`],
    };
  }
}

export function setSlotTile(slots = [], slotId, tileCode) {
  const validation = validateTileCode(tileCode);
  if (!validation.isValid) {
    return { slots: cloneSlots(slots), errors: validation.errors, warnings: [] };
  }

  let found = false;
  const next = cloneSlots(slots).map((slot) => {
    if (slot.id !== slotId) return slot;
    found = true;
    return {
      ...slot,
      tile: validation.tileCode,
      source: slot.source === "unknown" ? "manual" : slot.source,
    };
  });

  return {
    slots: next,
    errors: found ? [] : [`未找到牌槽：${slotId}`],
    warnings: [],
  };
}

export function clearSlotTile(slots = [], slotId) {
  let found = false;
  const next = cloneSlots(slots).map((slot) => {
    if (slot.id !== slotId) return slot;
    found = true;
    return { ...slot, tile: "" };
  });
  return {
    slots: next,
    errors: found ? [] : [`未找到牌槽：${slotId}`],
    warnings: [],
  };
}

export function removeSlot(slots = [], slotId) {
  const next = cloneSlots(slots).filter((slot) => slot.id !== slotId);
  return {
    slots: next,
    errors: next.length === slots.length ? [`未找到牌槽：${slotId}`] : [],
    warnings: [],
  };
}

export function validateAnnotatedSlots(slots = []) {
  const errors = [];
  const warnings = [];
  const counts = Array(34).fill(0);
  const normalizedSlots = [];

  if (!Array.isArray(slots)) {
    return {
      isValid: false,
      errors: ["牌槽必须是数组。"],
      warnings: [],
      normalizedSlots: [],
    };
  }

  slots.forEach((slot, index) => {
    const target = slot?.target ?? "concealedHand";
    const normalized = {
      ...slot,
      id: slot?.id || `slot-${index + 1}`,
      target,
    };

    if (!isValidImageInputTarget(target)) {
      errors.push(`牌槽 ${normalized.id} 的目标区域无效：${target}`);
    }

    if (!normalized.tile) {
      warnings.push(`牌槽 ${normalized.id} 尚未填写牌面。`);
      normalizedSlots.push(normalized);
      return;
    }

    const tileValidation = validateTileCode(normalized.tile);
    if (!tileValidation.isValid) {
      errors.push(`牌槽 ${normalized.id}：${tileValidation.errors.join(" ")}`);
      normalizedSlots.push(normalized);
      return;
    }

    counts[tileValidation.tileId] += 1;
    normalizedSlots.push({
      ...normalized,
      tile: tileValidation.tileCode,
    });
  });

  counts.forEach((count, id) => {
    if (count > 4) {
      errors.push(`${TILE_TYPES[id].label} 已标注 ${count} 张，超过 4 张上限。`);
    }
  });

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    normalizedSlots,
    counts,
  };
}

export function filledSlots(slots = []) {
  return cloneSlots(slots).filter((slot) => Boolean(slot.tile));
}

function cloneSlots(slots) {
  return Array.isArray(slots) ? slots.map((slot) => ({ ...slot })) : [];
}
