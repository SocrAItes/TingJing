import {
  REVIEW_LIMIT,
  REVIEW_STORAGE_KEY,
  RULE_PACK_STORAGE_KEY,
  TRAINING_LIMIT,
  TRAINING_STORAGE_KEY,
  UI_PREFERENCES_STORAGE_KEY,
  createMemoryStorage,
} from "./storage.mjs";
import { REVIEW_SCHEMA_VERSION } from "./review.mjs";
import { TRAINING_SCHEMA_VERSION } from "./training.mjs";
import { CUSTOM_RULE_PACK_LIMIT, validateRulePack } from "./rulePacks.mjs";
import {
  VISION_TEMPLATE_LIMIT,
  VISION_TEMPLATE_STORAGE_KEY,
  validateVisionTemplate,
} from "./visionTemplates.mjs";
import {
  SESSION_STORAGE_KEY,
  SESSION_STORAGE_LIMIT,
  validateSession,
} from "./sessionLog.mjs";
import { normalizeUiMode } from "./productMode.mjs";

export { createMemoryStorage };

export const DATA_CENTER_SCHEMA_VERSION = 1;
export const DATA_CENTER_APP = "TingJing";

export const DATA_DOMAINS = Object.freeze({
  REVIEWS: "reviews",
  TRAINING: "trainingQuestions",
  RULE_PACKS: "customRulePacks",
  VISION_TEMPLATES: "visionTemplates",
  SESSIONS: "sessions",
  UI_SETTINGS: "uiSettings",
});

const DOMAIN_CONFIG = Object.freeze({
  [DATA_DOMAINS.REVIEWS]: {
    key: REVIEW_STORAGE_KEY,
    limit: REVIEW_LIMIT,
    kind: "array",
    validator: isValidReview,
  },
  [DATA_DOMAINS.TRAINING]: {
    key: TRAINING_STORAGE_KEY,
    limit: TRAINING_LIMIT,
    kind: "array",
    validator: isValidTraining,
  },
  [DATA_DOMAINS.RULE_PACKS]: {
    key: RULE_PACK_STORAGE_KEY,
    limit: CUSTOM_RULE_PACK_LIMIT,
    kind: "array",
    validator: isValidRulePack,
  },
  [DATA_DOMAINS.VISION_TEMPLATES]: {
    key: VISION_TEMPLATE_STORAGE_KEY,
    limit: VISION_TEMPLATE_LIMIT,
    kind: "array",
    validator: isValidVisionTemplate,
  },
  [DATA_DOMAINS.SESSIONS]: {
    key: SESSION_STORAGE_KEY,
    limit: SESSION_STORAGE_LIMIT,
    kind: "array",
    validator: isValidSession,
  },
  [DATA_DOMAINS.UI_SETTINGS]: {
    key: UI_PREFERENCES_STORAGE_KEY,
    limit: 1,
    kind: "object",
    validator: isValidUiSettings,
  },
});

export function collectLocalDataSummary(storageLike) {
  const storage = resolveStorage(storageLike);
  const domains = {};
  const warnings = [];
  const errors = [];
  let totalBytesApprox = 0;

  for (const [domain, config] of Object.entries(DOMAIN_CONFIG)) {
    const raw = safeGet(storage, config.key);
    const bytesApprox = raw.value ? approximateBytes(raw.value) : 0;
    totalBytesApprox += bytesApprox;
    const parsed = parseStoredValue(raw.value, config.kind);
    if (raw.error) errors.push(`${domain}: ${raw.error}`);
    if (parsed.error) warnings.push(`${domain}: ${parsed.error}`);
    domains[domain] = {
      key: config.key,
      count: parsed.corrupted ? 0 : countDomainItems(parsed.value, config.kind),
      bytesApprox,
      corrupted: parsed.corrupted,
      present: raw.value !== null,
    };
  }

  return {
    ok: errors.length === 0,
    domains,
    totalBytesApprox,
    warnings,
    errors,
  };
}

export function exportAllLocalData(storageLike) {
  const storage = resolveStorage(storageLike);
  const warnings = [];
  const data = {};

  for (const [domain, config] of Object.entries(DOMAIN_CONFIG)) {
    const raw = safeGet(storage, config.key);
    const parsed = parseStoredValue(raw.value, config.kind);
    if (raw.error) warnings.push(`${domain}: ${raw.error}`);
    if (parsed.error) warnings.push(`${domain}: ${parsed.error}`);
    data[domain] = sanitizeForExport(parsed.corrupted ? defaultValueForKind(config.kind) : parsed.value, config);
  }

  const payload = {
    app: DATA_CENTER_APP,
    schemaVersion: DATA_CENTER_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data,
    warnings,
  };
  if (containsForbiddenPayload(payload)) {
    payload.warnings.push("Forbidden image/blob payload was removed from export.");
    payload.data = sanitizeForExport(payload.data, null);
  }
  return JSON.stringify(payload, null, 2);
}

export function validateBackupPayload(payload) {
  const errors = [];
  if (!payload || typeof payload !== "object") errors.push("Backup payload must be an object.");
  if (payload?.app !== DATA_CENTER_APP) errors.push("Backup payload is not a TingJing export.");
  if (payload?.schemaVersion !== DATA_CENTER_SCHEMA_VERSION) errors.push("Backup schemaVersion mismatch.");
  if (!payload?.data || typeof payload.data !== "object") errors.push("Backup payload missing data.");
  if (containsForbiddenPayload(payload)) errors.push("Backup must not contain base64, blob URLs, or objectUrl fields.");
  return { isValid: errors.length === 0, errors };
}

export function importAllLocalData(json, storageLike, options = {}) {
  let payload;
  try {
    payload = typeof json === "string" ? JSON.parse(json) : json;
  } catch (error) {
    return { ok: false, imported: {}, skipped: 0, errors: [`Backup JSON parse failed: ${error.message}`] };
  }

  const validation = validateBackupPayload(payload);
  if (!validation.isValid) {
    return { ok: false, imported: {}, skipped: 0, errors: validation.errors };
  }

  const storage = resolveStorage(storageLike);
  if (!storage) return { ok: false, imported: {}, skipped: 0, errors: ["localStorage unavailable."] };

  const imported = {};
  let skipped = 0;
  const errors = [];

  for (const [domain, config] of Object.entries(DOMAIN_CONFIG)) {
    const incomingRaw = payload.data?.[domain] ?? defaultValueForKind(config.kind);
    if (config.kind === "object") {
      const result = writeObjectDomain(domain, config, incomingRaw, storage, options);
      imported[domain] = result.imported;
      skipped += result.skipped;
      errors.push(...result.errors);
    } else {
      const result = mergeArrayDomain(domain, config, incomingRaw, storage, options);
      imported[domain] = result.imported;
      skipped += result.skipped;
      errors.push(...result.errors);
    }
  }

  return {
    ok: errors.length === 0 || Object.values(imported).some((count) => count > 0),
    imported,
    skipped,
    errors,
    summary: collectLocalDataSummary(storage),
  };
}

export function clearLocalDataDomain(domain, storageLike) {
  const config = DOMAIN_CONFIG[domain];
  if (!config) return { ok: false, error: `Unknown data domain: ${domain}` };
  const storage = resolveStorage(storageLike);
  if (!storage) return { ok: false, error: "localStorage unavailable." };
  try {
    storage.removeItem(config.key);
    return { ok: true, domain };
  } catch (error) {
    return { ok: false, error: error.message, domain };
  }
}

export function clearAllLocalUserData(storageLike) {
  const storage = resolveStorage(storageLike);
  if (!storage) return { ok: false, error: "localStorage unavailable.", cleared: [] };
  const cleared = [];
  const errors = [];
  for (const [domain, config] of Object.entries(DOMAIN_CONFIG)) {
    try {
      storage.removeItem(config.key);
      cleared.push(domain);
    } catch (error) {
      errors.push(`${domain}: ${error.message}`);
    }
  }
  return { ok: errors.length === 0, cleared, errors };
}

function mergeArrayDomain(domain, config, incomingRaw, storage, options) {
  const incoming = Array.isArray(incomingRaw) ? incomingRaw : [];
  const existing = options.overwrite ? [] : readArrayDomain(storage, config.key);
  const existingIds = new Set(existing.map((item) => item.id));
  const accepted = [];
  const errors = [];
  let skipped = 0;

  for (const item of incoming) {
    const normalized = normalizeDomainItem(item, config);
    if (!normalized.ok) {
      skipped += 1;
      errors.push(`${domain}: ${normalized.error}`);
      continue;
    }
    if (existingIds.has(normalized.item.id)) {
      skipped += 1;
      continue;
    }
    existingIds.add(normalized.item.id);
    accepted.push(normalized.item);
  }

  const next = trimRecent([...accepted, ...existing], config.limit);
  const write = safeSet(storage, config.key, JSON.stringify(next));
  return {
    imported: accepted.length,
    skipped,
    errors: write.error ? [...errors, `${domain}: ${write.error}`] : errors,
  };
}

function writeObjectDomain(domain, config, incomingRaw, storage, options) {
  const validation = config.validator(incomingRaw);
  if (!validation.ok) return { imported: 0, skipped: 1, errors: [`${domain}: ${validation.error}`] };
  const current = options.overwrite ? {} : parseStoredValue(safeGet(storage, config.key).value, "object").value ?? {};
  const next = { ...current, ...validation.item };
  const write = safeSet(storage, config.key, JSON.stringify(next));
  return {
    imported: 1,
    skipped: 0,
    errors: write.error ? [`${domain}: ${write.error}`] : [],
  };
}

function readArrayDomain(storage, key) {
  const parsed = parseStoredValue(safeGet(storage, key).value, "array");
  return parsed.corrupted || !Array.isArray(parsed.value) ? [] : parsed.value;
}

function normalizeDomainItem(item, config) {
  if (containsForbiddenPayload(item)) return { ok: false, error: "record contains forbidden image/blob payload." };
  const validation = config.validator(item);
  if (!validation.ok) return validation;
  return { ok: true, item: validation.item };
}

function isValidReview(item) {
  return item?.id && item.schemaVersion === REVIEW_SCHEMA_VERSION && item.state && item.analysis
    ? { ok: true, item: clonePlain(item) }
    : { ok: false, error: "invalid review record." };
}

function isValidTraining(item) {
  return item?.id && item.schemaVersion === TRAINING_SCHEMA_VERSION && item.state && item.answer
    ? { ok: true, item: clonePlain(item) }
    : { ok: false, error: "invalid training question." };
}

function isValidRulePack(item) {
  const validation = validateRulePack({ ...item, category: "custom" });
  return validation.isValid
    ? { ok: true, item: validation.rulePack }
    : { ok: false, error: validation.errors.join(" ") || "invalid rule pack." };
}

function isValidVisionTemplate(item) {
  const validation = validateVisionTemplate(item);
  return validation.isValid
    ? { ok: true, item: validation.template }
    : { ok: false, error: validation.errors.join(" ") || "invalid vision template." };
}

function isValidSession(item) {
  const validation = validateSession(item);
  return validation.isValid
    ? { ok: true, item: validation.session }
    : { ok: false, error: validation.errors.join(" ") || "invalid session." };
}

function isValidUiSettings(item = {}) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return { ok: false, error: "invalid UI settings." };
  }
  return {
    ok: true,
    item: {
      ...clonePlain(item),
      ...(item.uiMode ? { uiMode: normalizeUiMode(item.uiMode) } : {}),
      ...(Array.isArray(item.collapsedSections)
        ? { collapsedSections: [...new Set(item.collapsedSections.filter((value) => typeof value === "string"))] }
        : {}),
      ...(typeof item.lastSelectedRulePackId === "string" ? { lastSelectedRulePackId: item.lastSelectedRulePackId } : {}),
    },
  };
}

function sanitizeForExport(value, config) {
  if (Array.isArray(value)) {
    return value
      .filter((item) => !containsForbiddenPayload(item))
      .map((item) => (config?.validator ? normalizeDomainItem(item, config).item : clonePlain(item)))
      .filter(Boolean);
  }
  if (!value || typeof value !== "object") return value;
  const output = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "objectUrl" || containsForbiddenPayload(item)) continue;
    output[key] = sanitizeForExport(item, null);
  }
  return output;
}

function countDomainItems(value, kind) {
  if (kind === "array") return Array.isArray(value) ? value.length : 0;
  if (kind === "object") return value && Object.keys(value).length ? 1 : 0;
  return 0;
}

function parseStoredValue(raw, kind) {
  if (raw === null || raw === undefined || raw === "") {
    return { value: defaultValueForKind(kind), corrupted: false, error: "" };
  }
  try {
    const parsed = JSON.parse(raw);
    if (kind === "array" && !Array.isArray(parsed)) return { value: [], corrupted: true, error: "stored value is not an array." };
    if (kind === "object" && (!parsed || typeof parsed !== "object" || Array.isArray(parsed))) {
      return { value: {}, corrupted: true, error: "stored value is not an object." };
    }
    return { value: parsed, corrupted: false, error: "" };
  } catch (error) {
    return { value: defaultValueForKind(kind), corrupted: true, error: error.message };
  }
}

function defaultValueForKind(kind) {
  return kind === "array" ? [] : {};
}

function safeGet(storage, key) {
  if (!storage) return { value: null, error: "localStorage unavailable." };
  try {
    return { value: storage.getItem(key), error: "" };
  } catch (error) {
    return { value: null, error: error.message };
  }
}

function safeSet(storage, key, value) {
  if (!storage) return { ok: false, error: "localStorage unavailable." };
  try {
    storage.setItem(key, value);
    return { ok: true, error: "" };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function trimRecent(items, limit) {
  return [...items]
    .sort((left, right) => String(right.updatedAt ?? right.createdAt ?? "").localeCompare(String(left.updatedAt ?? left.createdAt ?? "")))
    .slice(0, limit);
}

function approximateBytes(raw) {
  return typeof raw === "string" ? raw.length * 2 : JSON.stringify(raw ?? "").length * 2;
}

function containsForbiddenPayload(value, seen = new Set()) {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") {
    return value.startsWith("blob:") || value.includes("data:image") || value.includes(";base64,") || value.toLowerCase().includes("base64");
  }
  if (typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Object.prototype.hasOwnProperty.call(value, "objectUrl")) return true;
  return Object.values(value).some((item) => containsForbiddenPayload(item, seen));
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function clonePlain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}
