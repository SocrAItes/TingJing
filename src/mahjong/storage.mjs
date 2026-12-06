import { REVIEW_SCHEMA_VERSION } from "./review.mjs";
import { TRAINING_SCHEMA_VERSION } from "./training.mjs";
import { DEFAULT_UI_MODE, normalizeUiMode } from "./productMode.mjs";
import {
  CUSTOM_RULE_PACK_LIMIT,
  deserializeRulePacks,
  validateRulePack,
} from "./rulePacks.mjs";

export const REVIEW_STORAGE_KEY = "tingjing.reviews.v1";
export const TRAINING_STORAGE_KEY = "tingjing.training.v1";
export const RULE_PACK_STORAGE_KEY = "tingjing.rulePacks.v1";
export const UI_PREFERENCES_STORAGE_KEY = "tingjing.uiPreferences.v1";
export const REVIEW_LIMIT = 100;
export const TRAINING_LIMIT = 200;
export const EXPORT_SCHEMA_VERSION = 1;

export function createMemoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
    clear() {
      data.clear();
    },
  };
}

export function saveReviewSnapshot(snapshot, options = {}) {
  return saveItem(REVIEW_STORAGE_KEY, snapshot, REVIEW_LIMIT, isValidReview, options);
}

export function loadReviewSnapshots(options = {}) {
  return loadCollection(REVIEW_STORAGE_KEY, options).items;
}

export function deleteReviewSnapshot(id, options = {}) {
  return deleteItem(REVIEW_STORAGE_KEY, id, options);
}

export function clearReviewSnapshots(options = {}) {
  return clearCollection(REVIEW_STORAGE_KEY, options);
}

export function saveTrainingQuestion(question, options = {}) {
  return saveItem(TRAINING_STORAGE_KEY, question, TRAINING_LIMIT, isValidTrainingQuestion, options);
}

export function loadTrainingQuestions(options = {}) {
  return loadCollection(TRAINING_STORAGE_KEY, options).items;
}

export function deleteTrainingQuestion(id, options = {}) {
  return deleteItem(TRAINING_STORAGE_KEY, id, options);
}

export function clearTrainingQuestions(options = {}) {
  return clearCollection(TRAINING_STORAGE_KEY, options);
}

export function saveCustomRulePack(rulePack, options = {}) {
  const validation = validateRulePack({ ...rulePack, category: "custom" });
  if (!validation.isValid) {
    return { ok: false, error: validation.errors.join(" "), items: loadCustomRulePacks(options) };
  }
  return saveItem(RULE_PACK_STORAGE_KEY, validation.rulePack, CUSTOM_RULE_PACK_LIMIT, isValidCustomRulePack, options);
}

export function loadCustomRulePacks(options = {}) {
  return loadCollection(RULE_PACK_STORAGE_KEY, options).items.filter(isValidCustomRulePack);
}

export function deleteCustomRulePack(id, options = {}) {
  return deleteItem(RULE_PACK_STORAGE_KEY, id, options);
}

export function clearCustomRulePacks(options = {}) {
  return clearCollection(RULE_PACK_STORAGE_KEY, options);
}

export function saveUiPreferences(preferences = {}, options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return { ok: false, error: "localStorage 不可用。" };
  const normalized = normalizeUiPreferences(preferences);
  try {
    storage.setItem(UI_PREFERENCES_STORAGE_KEY, JSON.stringify(normalized));
    return { ok: true, preferences: normalized };
  } catch (error) {
    return { ok: false, error: error.message, preferences: normalized };
  }
}

export function loadUiPreferences(options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return normalizeUiPreferences();
  try {
    const raw = storage.getItem(UI_PREFERENCES_STORAGE_KEY);
    return normalizeUiPreferences(raw ? JSON.parse(raw) : {});
  } catch {
    return normalizeUiPreferences();
  }
}

export function serializeReviewData({ reviews = [], trainingQuestions = [], customRulePacks = [] } = {}) {
  return JSON.stringify(
    {
      app: "TingJing",
      schemaVersion: EXPORT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      reviews,
      trainingQuestions,
      customRulePacks,
    },
    null,
    2,
  );
}

export function deserializeReviewData(json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch (error) {
    return {
      ok: false,
      reviews: [],
      trainingQuestions: [],
      errors: [`JSON 解析失败：${error.message}`],
    };
  }

  const errors = [];
  if (!data || data.app !== "TingJing") errors.push("导入数据不是 TingJing 导出格式。");
  if (data?.schemaVersion !== EXPORT_SCHEMA_VERSION) errors.push("导入数据 schemaVersion 不匹配。");

  const reviews = Array.isArray(data?.reviews) ? data.reviews.filter(isValidReview) : [];
  const trainingQuestions = Array.isArray(data?.trainingQuestions)
    ? data.trainingQuestions.filter(isValidTrainingQuestion)
    : [];
  const rulePackParse = deserializeRulePacks({
    app: "TingJing",
    schemaVersion: data?.schemaVersion,
    customRulePacks: data?.customRulePacks ?? [],
  });
  const customRulePacks = rulePackParse.customRulePacks;

  const invalidReviewCount = Array.isArray(data?.reviews) ? data.reviews.length - reviews.length : 0;
  const invalidTrainingCount = Array.isArray(data?.trainingQuestions)
    ? data.trainingQuestions.length - trainingQuestions.length
    : 0;
  if (invalidReviewCount > 0) errors.push(`${invalidReviewCount} 条复盘数据无效，已跳过。`);
  if (invalidTrainingCount > 0) errors.push(`${invalidTrainingCount} 道训练题无效，已跳过。`);

  return {
    ok: errors.length === 0 || reviews.length > 0 || trainingQuestions.length > 0 || customRulePacks.length > 0,
    reviews,
    trainingQuestions,
    customRulePacks,
    errors: [...errors, ...rulePackParse.errors],
  };
}

export function exportReviewData(options = {}) {
  return serializeReviewData({
    reviews: loadReviewSnapshots(options),
    trainingQuestions: loadTrainingQuestions(options),
    customRulePacks: loadCustomRulePacks(options),
  });
}

export function importReviewData(json, options = {}) {
  const parsed = deserializeReviewData(json);
  if (!parsed.ok && parsed.reviews.length === 0 && parsed.trainingQuestions.length === 0) {
    return {
      ok: false,
      importedReviews: 0,
      importedTrainingQuestions: 0,
      skipped: 0,
      errors: parsed.errors,
    };
  }

  const errors = [...parsed.errors];
  if (options.overwrite) {
    clearReviewSnapshots(options);
    clearTrainingQuestions(options);
    clearCustomRulePacks(options);
  }

  const reviewMerge = mergeCollection(REVIEW_STORAGE_KEY, parsed.reviews, REVIEW_LIMIT, isValidReview, options);
  const trainingMerge = mergeCollection(
    TRAINING_STORAGE_KEY,
    parsed.trainingQuestions,
    TRAINING_LIMIT,
    isValidTrainingQuestion,
    options,
  );
  const rulePackMerge = mergeCollection(
    RULE_PACK_STORAGE_KEY,
    parsed.customRulePacks ?? [],
    CUSTOM_RULE_PACK_LIMIT,
    isValidCustomRulePack,
    options,
  );

  return {
    ok: reviewMerge.ok && trainingMerge.ok && rulePackMerge.ok,
    importedReviews: reviewMerge.imported,
    importedTrainingQuestions: trainingMerge.imported,
    importedRulePacks: rulePackMerge.imported,
    skipped: reviewMerge.skipped + trainingMerge.skipped + rulePackMerge.skipped,
    errors: [...errors, ...reviewMerge.errors, ...trainingMerge.errors, ...rulePackMerge.errors],
  };
}

function saveItem(key, item, limit, validator, options) {
  if (!validator(item)) return { ok: false, error: "数据结构无效。", items: loadCollection(key, options).items };
  const loaded = loadCollection(key, options);
  if (!loaded.ok) return { ok: false, error: loaded.error, items: [] };
  const withoutDuplicate = loaded.items.filter((existing) => existing.id !== item.id);
  const items = trimRecent([clonePlain(item), ...withoutDuplicate], limit);
  return writeCollection(key, items, options);
}

function mergeCollection(key, incoming, limit, validator, options) {
  const loaded = loadCollection(key, options);
  if (!loaded.ok) return { ok: false, imported: 0, skipped: 0, errors: [loaded.error] };
  const existingIds = new Set(loaded.items.map((item) => item.id));
  const valid = incoming.filter(validator);
  const fresh = valid.filter((item) => !existingIds.has(item.id));
  const skipped = incoming.length - fresh.length;
  const write = writeCollection(key, trimRecent([...fresh.map(clonePlain), ...loaded.items], limit), options);
  return {
    ok: write.ok,
    imported: fresh.length,
    skipped,
    errors: write.ok ? [] : [write.error],
  };
}

function loadCollection(key, options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return { ok: false, items: [], error: "localStorage 不可用。" };
  try {
    const raw = storage.getItem(key);
    if (!raw) return { ok: true, items: [] };
    const parsed = JSON.parse(raw);
    return { ok: true, items: Array.isArray(parsed) ? parsed : [] };
  } catch (error) {
    return { ok: true, items: [], error: `本地数据损坏，已忽略：${error.message}` };
  }
}

function writeCollection(key, items, options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return { ok: false, error: "localStorage 不可用。", items: [] };
  try {
    storage.setItem(key, JSON.stringify(items));
    return { ok: true, items };
  } catch (error) {
    return { ok: false, error: error.message, items: [] };
  }
}

function deleteItem(key, id, options = {}) {
  const loaded = loadCollection(key, options);
  if (!loaded.ok) return { ok: false, error: loaded.error, items: [] };
  const items = loaded.items.filter((item) => item.id !== id);
  return writeCollection(key, items, options);
}

function clearCollection(key, options = {}) {
  const storage = resolveStorage(options.storage);
  if (!storage) return { ok: false, error: "localStorage 不可用。" };
  try {
    storage.removeItem(key);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function trimRecent(items, limit) {
  return [...items]
    .sort((left, right) => String(right.createdAt ?? "").localeCompare(String(left.createdAt ?? "")))
    .slice(0, limit);
}

function isValidReview(item) {
  return Boolean(item?.id && item.schemaVersion === REVIEW_SCHEMA_VERSION && item.state && item.analysis);
}

function isValidTrainingQuestion(item) {
  return Boolean(item?.id && item.schemaVersion === TRAINING_SCHEMA_VERSION && item.state && item.answer);
}

function isValidCustomRulePack(item) {
  const validation = validateRulePack({ ...item, category: "custom" });
  return validation.isValid;
}

function normalizeUiPreferences(preferences = {}) {
  return {
    uiMode: normalizeUiMode(preferences.uiMode ?? DEFAULT_UI_MODE),
    lastSelectedRulePackId: typeof preferences.lastSelectedRulePackId === "string"
      ? preferences.lastSelectedRulePackId
      : null,
    collapsedSections: Array.isArray(preferences.collapsedSections)
      ? [...new Set(preferences.collapsedSections.filter((item) => typeof item === "string"))]
      : [],
  };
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

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}
