import { createMemoryStorage } from "./storage.mjs";
import { TILE_TYPES, tileIdFromShort, tileLabel, tileShort } from "./tiles.mjs";

export const VISION_TEMPLATE_SCHEMA_VERSION = 1;
export const VISION_TEMPLATE_STORAGE_KEY = "tingjing.visionTemplates.v1";
export const VISION_TEMPLATE_LIMIT = 300;
export const VISION_TEMPLATE_EXPORT_SCHEMA_VERSION = 1;
export const MAX_FINGERPRINT_LENGTH = 1024;
export const RECOMMENDED_FINGERPRINT_LENGTH = 16 * 24;

export { createMemoryStorage };

export function createVisionTemplate({
  id = createTemplateId(),
  createdAt = new Date().toISOString(),
  tile,
  source = "user-corrected-slot",
  imageProfile = {},
  fingerprint,
  sampleCount = 1,
  note = "",
} = {}) {
  const tileId = tileIdFromShort(tile);
  const template = {
    id,
    schemaVersion: VISION_TEMPLATE_SCHEMA_VERSION,
    createdAt,
    tile: tileShort(tileId),
    label: tileLabel(tileId),
    source,
    imageProfile: normalizeImageProfile(imageProfile),
    fingerprint: normalizeFingerprint(fingerprint),
    sampleCount: Number.isInteger(sampleCount) && sampleCount > 0 ? sampleCount : 1,
    note: String(note ?? ""),
  };
  const validation = validateVisionTemplate(template);
  if (!validation.isValid) {
    throw new RangeError(validation.errors.join(" "));
  }
  return validation.template;
}

export function createTemplateFromCorrectedSlot({
  imageInput,
  slot,
  fingerprint,
  tile = slot?.tile,
  note = "",
} = {}) {
  if (!slot?.id) throw new RangeError("slot is required.");
  if (!tile) throw new RangeError("slot must have a corrected tile.");
  if (!Array.isArray(fingerprint) || fingerprint.length === 0) throw new RangeError("fingerprint is required.");
  return createVisionTemplate({
    tile,
    fingerprint,
    source: "user-corrected-slot",
    imageProfile: {
      width: 16,
      height: 24,
      colorMode: "grayscale",
      normalization: "centered-mean",
      ...(imageInput?.imageMeta ? { sourceWidth: imageInput.imageMeta.width, sourceHeight: imageInput.imageMeta.height } : {}),
    },
    note,
  });
}

export function validateVisionTemplate(template) {
  const errors = [];
  const warnings = [];
  let tileId = null;

  if (!template || typeof template !== "object") {
    return { isValid: false, errors: ["模板必须是对象。"], warnings: [], template: null };
  }
  if (template.schemaVersion !== VISION_TEMPLATE_SCHEMA_VERSION) errors.push("模板 schemaVersion 无效。");
  if (!template.id || typeof template.id !== "string") errors.push("模板 id 必须存在。");
  try {
    tileId = tileIdFromShort(template.tile);
  } catch {
    errors.push(`模板牌面无效：${template.tile}`);
  }
  if (!Array.isArray(template.fingerprint) || template.fingerprint.length === 0) {
    errors.push("模板 fingerprint 必须存在。");
  } else if (template.fingerprint.length > MAX_FINGERPRINT_LENGTH) {
    errors.push(`模板 fingerprint 过大，最多 ${MAX_FINGERPRINT_LENGTH} 个数值。`);
  } else if (template.fingerprint.length > RECOMMENDED_FINGERPRINT_LENGTH) {
    warnings.push("模板 fingerprint 较大，建议使用 16×24 归一化指纹。");
  }
  if (Array.isArray(template.fingerprint) && template.fingerprint.some((value) => !Number.isFinite(Number(value)))) {
    errors.push("模板 fingerprint 只能包含有限数字。");
  }

  const normalized = {
    ...template,
    schemaVersion: VISION_TEMPLATE_SCHEMA_VERSION,
    tile: tileId === null ? template.tile : tileShort(tileId),
    label: tileId === null ? template.label ?? "" : TILE_TYPES[tileId].label,
    source: template.source || "user-corrected-slot",
    imageProfile: normalizeImageProfile(template.imageProfile),
    fingerprint: Array.isArray(template.fingerprint) ? normalizeFingerprint(template.fingerprint) : [],
    sampleCount: Number.isInteger(template.sampleCount) && template.sampleCount > 0 ? template.sampleCount : 1,
    note: String(template.note ?? ""),
  };

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    template: errors.length ? null : normalized,
  };
}

export function saveVisionTemplate(template, options = {}) {
  const validation = validateVisionTemplate(template);
  const loaded = loadTemplateCollection(options);
  if (!validation.isValid) {
    return { ok: false, error: validation.errors.join(" "), templates: loaded.templates };
  }
  const withoutDuplicate = loaded.templates.filter((item) => item.id !== validation.template.id);
  const templates = trimRecent([validation.template, ...withoutDuplicate], VISION_TEMPLATE_LIMIT);
  return writeTemplateCollection(templates, options);
}

export function loadVisionTemplates(options = {}) {
  return loadTemplateCollection(options).templates;
}

export function deleteVisionTemplate(id, options = {}) {
  const loaded = loadTemplateCollection(options);
  return writeTemplateCollection(loaded.templates.filter((template) => template.id !== id), options);
}

export function clearVisionTemplates(options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return { ok: false, error: "localStorage 不可用。" };
  try {
    storage.removeItem(VISION_TEMPLATE_STORAGE_KEY);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export function getVisionTemplateStats(templates = []) {
  const valid = templates.filter((template) => validateVisionTemplate(template).isValid);
  return {
    templateCount: valid.length,
    tileCoverageCount: new Set(valid.map((template) => template.tile)).size,
  };
}

export function serializeVisionTemplates({ templates = [] } = {}) {
  return JSON.stringify(
    {
      app: "TingJing",
      schemaVersion: VISION_TEMPLATE_EXPORT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      templates,
    },
    null,
    2,
  );
}

export function deserializeVisionTemplates(json) {
  let parsed;
  try {
    parsed = typeof json === "string" ? JSON.parse(json) : json;
  } catch (error) {
    return { ok: false, templates: [], skipped: 0, errors: [`JSON 解析失败：${error.message}`] };
  }
  const errors = [];
  if (!parsed || parsed.app !== "TingJing") errors.push("导入数据不是 TingJing 模板格式。");
  if (parsed?.schemaVersion !== VISION_TEMPLATE_EXPORT_SCHEMA_VERSION) errors.push("模板 schemaVersion 不匹配。");
  const seen = new Set();
  const templates = [];
  let skipped = 0;

  for (const item of Array.isArray(parsed?.templates) ? parsed.templates : []) {
    const validation = validateVisionTemplate(item);
    if (!validation.isValid) {
      skipped += 1;
      errors.push(...validation.errors);
      continue;
    }
    if (seen.has(validation.template.id)) {
      skipped += 1;
      continue;
    }
    seen.add(validation.template.id);
    templates.push(validation.template);
  }

  return {
    ok: errors.length === 0 || templates.length > 0,
    templates,
    skipped,
    errors,
  };
}

export function exportVisionTemplates(options = {}) {
  return serializeVisionTemplates({ templates: loadVisionTemplates(options) });
}

export function importVisionTemplates(json, options = {}) {
  const parsed = deserializeVisionTemplates(json);
  if (!parsed.ok && parsed.templates.length === 0) {
    return { ok: false, imported: 0, skipped: parsed.skipped, errors: parsed.errors, templates: loadVisionTemplates(options) };
  }
  const loaded = loadTemplateCollection(options);
  const existingIds = new Set(loaded.templates.map((template) => template.id));
  const fresh = parsed.templates.filter((template) => !existingIds.has(template.id));
  const skipped = parsed.skipped + (parsed.templates.length - fresh.length);
  const write = writeTemplateCollection(trimRecent([...fresh, ...loaded.templates], VISION_TEMPLATE_LIMIT), options);
  return {
    ok: write.ok,
    imported: fresh.length,
    skipped,
    errors: [...parsed.errors, ...(write.ok ? [] : [write.error])],
    templates: write.templates,
  };
}

function loadTemplateCollection(options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return { ok: false, templates: [], error: "localStorage 不可用。" };
  try {
    const raw = storage.getItem(VISION_TEMPLATE_STORAGE_KEY);
    if (!raw) return { ok: true, templates: [] };
    const parsed = JSON.parse(raw);
    const source = Array.isArray(parsed) ? parsed : [];
    return {
      ok: true,
      templates: source
        .map((template) => validateVisionTemplate(template))
        .filter((validation) => validation.isValid)
        .map((validation) => validation.template),
    };
  } catch (error) {
    return { ok: true, templates: [], error: `本地模板数据损坏，已忽略：${error.message}` };
  }
}

function writeTemplateCollection(templates, options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return { ok: false, error: "localStorage 不可用。", templates: [] };
  const next = trimRecent(templates, VISION_TEMPLATE_LIMIT);
  try {
    storage.setItem(VISION_TEMPLATE_STORAGE_KEY, JSON.stringify(next));
    return { ok: true, templates: next };
  } catch (error) {
    return { ok: false, error: error.message, templates: [] };
  }
}

function normalizeImageProfile(profile = {}) {
  return {
    width: Number(profile.width ?? 16),
    height: Number(profile.height ?? 24),
    colorMode: profile.colorMode ?? "grayscale",
    normalization: profile.normalization ?? "centered-mean",
    ...(profile.sourceWidth ? { sourceWidth: Number(profile.sourceWidth) } : {}),
    ...(profile.sourceHeight ? { sourceHeight: Number(profile.sourceHeight) } : {}),
  };
}

function normalizeFingerprint(fingerprint = []) {
  return fingerprint.map((value) => Math.round(Number(value) * 1_000_000) / 1_000_000);
}

function trimRecent(templates, limit) {
  return [...templates]
    .sort((left, right) => String(right.createdAt ?? "").localeCompare(String(left.createdAt ?? "")))
    .slice(0, limit);
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    if (globalThis.localStorage) return globalThis.localStorage;
  } catch {
    return null;
  }
  return null;
}

function createTemplateId() {
  return `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
