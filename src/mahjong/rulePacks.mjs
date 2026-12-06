import { DEFAULT_RULE_CONFIG, normalizeRuleConfig } from "./rules.mjs";

export const RULE_PACK_SCHEMA_VERSION = 1;
export const DEFAULT_RULE_PACK_ID = "hong-kong-guangdong-no-flower-beta";
export const CUSTOM_RULE_PACK_LIMIT = 50;

const BUILT_IN_RULE_PACKS = [
  {
    id: DEFAULT_RULE_PACK_ID,
    schemaVersion: RULE_PACK_SCHEMA_VERSION,
    label: "港式/广东无花基础规则 Beta",
    shortLabel: "无花基础",
    description: "默认训练规则：136 张无花牌，允许 0 Fan 鸡糊，支持基础番型、七对和十三幺识别。",
    category: "built-in",
    locale: "zh-CN",
    config: {
      ...DEFAULT_RULE_CONFIG,
    },
    limits: {
      fanLimit: null,
    },
    warnings: ["训练用 Beta 规则包，不代表完整地区计分。"],
  },
  {
    id: "guangdong-chicken-pinghu-one-fan-beta",
    schemaVersion: RULE_PACK_SCHEMA_VERSION,
    label: "广东鸡平胡 1 Fan Beta",
    shortLabel: "鸡平胡 1 Fan",
    description: "训练 1 Fan 门槛下的鸡平胡判断：鸡糊作为概念保留，但 0 Fan 不满足最低番。",
    category: "built-in",
    locale: "zh-CN",
    config: {
      ...DEFAULT_RULE_CONFIG,
      allowChickenHand: true,
      minFan: 1,
      selfDrawAddsFan: true,
      concealedAddsFan: false,
    },
    limits: {
      fanLimit: null,
    },
    warnings: ["0 Fan 鸡糊不会通过最低番数判断。"],
  },
  {
    id: "guangdong-three-fan-training-beta",
    schemaVersion: RULE_PACK_SCHEMA_VERSION,
    label: "广东 3 Fan 门槛训练 Beta",
    shortLabel: "3 Fan 训练",
    description: "训练高门槛桌规下的策略选择：关闭鸡糊，最低 3 Fan，自摸和门清可加番。",
    category: "built-in",
    locale: "zh-CN",
    config: {
      ...DEFAULT_RULE_CONFIG,
      allowChickenHand: false,
      minFan: 3,
      selfDrawAddsFan: true,
      concealedAddsFan: true,
    },
    limits: {
      fanLimit: null,
    },
    warnings: ["用于训练高番门槛取舍，不是完整地方计分系统。"],
  },
  {
    id: "push-down-hu-training-beta",
    schemaVersion: RULE_PACK_SCHEMA_VERSION,
    label: "推倒胡训练 Beta",
    shortLabel: "推倒胡训练",
    description: "偏向能胡即可的训练模式：允许鸡糊，最低 0 Fan，关闭十三幺。",
    category: "built-in",
    locale: "zh-CN",
    config: {
      ...DEFAULT_RULE_CONFIG,
      allowChickenHand: true,
      minFan: 0,
      allowSevenPairs: true,
      allowThirteenOrphans: false,
      selfDrawAddsFan: false,
      concealedAddsFan: false,
      fanValues: {
        ...DEFAULT_RULE_CONFIG.fanValues,
        chickenHand: 0,
        allChows: 0,
        allPongs: 0,
        mixedOneSuit: 0,
        pureOneSuit: 0,
        sevenPairs: 0,
        thirteenOrphans: 0,
      },
    },
    limits: {
      fanLimit: null,
    },
    warnings: ["番值仅用于训练显示，不作为完整推倒胡地区计分。"],
  },
];

const BUILT_IN_IDS = new Set(BUILT_IN_RULE_PACKS.map((pack) => pack.id));
const TOP_LEVEL_FIELDS = new Set([
  "id",
  "schemaVersion",
  "label",
  "shortLabel",
  "description",
  "category",
  "locale",
  "config",
  "limits",
  "warnings",
  "createdAt",
  "updatedAt",
  "basePackId",
]);

const CONFIG_FIELDS = new Set([
  "flowers",
  "allowChickenHand",
  "minFan",
  "allowSevenPairs",
  "allowThirteenOrphans",
  "sevenPairsAllowsQuadAsTwoPairs",
  "selfDrawAddsFan",
  "concealedAddsFan",
  "enableBigHandHints",
  "fanValues",
]);

export function getBuiltInRulePacks() {
  return clonePlain(BUILT_IN_RULE_PACKS);
}

export function getRulePackById(id, customRulePacks = []) {
  return clonePlain([...customRulePacks, ...BUILT_IN_RULE_PACKS].find((pack) => pack.id === id) ?? null);
}

export function getAllRulePacks(customRulePacks = []) {
  return [...getBuiltInRulePacks(), ...customRulePacks.map(normalizeRulePack)];
}

export function normalizeRulePack(rulePack = {}) {
  const base = getRulePackById(rulePack.basePackId) ?? BUILT_IN_RULE_PACKS[0];
  const config = normalizeRuleConfig({
    ...(base.config ?? DEFAULT_RULE_CONFIG),
    ...(rulePack.config ?? {}),
    fanValues: {
      ...(base.config?.fanValues ?? DEFAULT_RULE_CONFIG.fanValues),
      ...(rulePack.config?.fanValues ?? {}),
    },
  });

  return {
    id: String(rulePack.id ?? "").trim(),
    schemaVersion: Number(rulePack.schemaVersion ?? RULE_PACK_SCHEMA_VERSION),
    label: String(rulePack.label ?? "").trim(),
    shortLabel: String(rulePack.shortLabel ?? rulePack.label ?? "").trim(),
    description: String(rulePack.description ?? "").trim(),
    category: rulePack.category === "custom" ? "custom" : "built-in",
    locale: rulePack.locale ?? "zh-CN",
    basePackId: rulePack.basePackId ?? null,
    createdAt: rulePack.createdAt ?? null,
    updatedAt: rulePack.updatedAt ?? null,
    config,
    limits: {
      fanLimit: rulePack.limits?.fanLimit ?? null,
    },
    warnings: Array.isArray(rulePack.warnings) ? [...rulePack.warnings] : [],
  };
}

export function validateRulePack(rulePack = {}) {
  const errors = [];
  const warnings = [];
  const normalized = normalizeRulePack(rulePack);

  if (!normalized.id) errors.push("规则包 id 必须存在。");
  if (normalized.schemaVersion !== RULE_PACK_SCHEMA_VERSION) errors.push("规则包 schemaVersion 必须为 1。");
  if (!normalized.label) errors.push("规则包名称必须存在。");
  if (normalized.category === "custom" && BUILT_IN_IDS.has(normalized.id)) {
    errors.push("自定义规则包不能覆盖内置规则包 id。");
  }
  if (rulePack.config?.flowers !== false && rulePack.config?.flowers !== undefined) {
    errors.push("当前版本仅支持 flowers=false 的无花规则。");
  }
  if (![0, 1, 3].includes(Number(rulePack.config?.minFan ?? normalized.config.minFan))) {
    errors.push("minFan 只支持 0 / 1 / 3。");
  }

  for (const field of [
    "allowChickenHand",
    "allowSevenPairs",
    "allowThirteenOrphans",
    "sevenPairsAllowsQuadAsTwoPairs",
    "selfDrawAddsFan",
    "concealedAddsFan",
  ]) {
    if (typeof normalized.config[field] !== "boolean") {
      errors.push(`${field} 必须是 boolean。`);
    }
  }

  for (const [name, value] of Object.entries(normalized.config.fanValues ?? {})) {
    if (!Number.isFinite(value) || value < 0) {
      errors.push(`fanValues.${name} 必须是非负数字。`);
    }
  }

  Object.keys(rulePack).forEach((field) => {
    if (!TOP_LEVEL_FIELDS.has(field)) warnings.push(`未知字段 ${field} 已保留但当前不会参与计算。`);
  });
  Object.keys(rulePack.config ?? {}).forEach((field) => {
    if (!CONFIG_FIELDS.has(field)) warnings.push(`未知配置字段 config.${field} 已忽略。`);
  });

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    rulePack: normalized,
  };
}

export function createRuleConfigFromPack(rulePack = {}) {
  return normalizeRuleConfig(normalizeRulePack(rulePack).config);
}

export function createCustomRulePack({
  basePackId = DEFAULT_RULE_PACK_ID,
  overrides = {},
  label = "",
  description = "",
} = {}) {
  const base = getRulePackById(basePackId) ?? BUILT_IN_RULE_PACKS[0];
  const createdAt = new Date().toISOString();
  const id = `custom-${slugify(label || "rule-pack")}-${Date.now().toString(36)}`;
  return normalizeRulePack({
    id,
    schemaVersion: RULE_PACK_SCHEMA_VERSION,
    label: label || `${base.shortLabel || base.label} 自定义`,
    shortLabel: label || "自定义规则",
    description: description || `基于 ${base.label} 创建。`,
    category: "custom",
    locale: "zh-CN",
    basePackId: base.id,
    createdAt,
    updatedAt: createdAt,
    config: {
      ...base.config,
      ...overrides,
      fanValues: {
        ...(base.config?.fanValues ?? DEFAULT_RULE_CONFIG.fanValues),
        ...(overrides.fanValues ?? {}),
      },
    },
    warnings: ["自定义训练规则包。"],
  });
}

export function serializeRulePacks({ customRulePacks = [] } = {}) {
  return JSON.stringify(
    {
      app: "TingJing",
      schemaVersion: RULE_PACK_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      customRulePacks,
    },
    null,
    2,
  );
}

export function deserializeRulePacks(json) {
  let data;
  try {
    data = typeof json === "string" ? JSON.parse(json) : json;
  } catch (error) {
    return { ok: false, customRulePacks: [], errors: [`规则包 JSON 解析失败：${error.message}`], skipped: 0 };
  }

  const errors = [];
  const customRulePacks = [];
  let skipped = 0;
  if (!data || data.app !== "TingJing") errors.push("导入数据不是 TingJing 格式。");
  if (data?.schemaVersion !== RULE_PACK_SCHEMA_VERSION) errors.push("规则包 schemaVersion 不匹配。");

  const incoming = Array.isArray(data?.customRulePacks) ? data.customRulePacks : [];
  const seen = new Set();
  incoming.forEach((pack) => {
    const validation = validateRulePack({ ...pack, category: "custom" });
    if (!validation.isValid || seen.has(validation.rulePack.id)) {
      skipped += 1;
      errors.push(...validation.errors);
      return;
    }
    seen.add(validation.rulePack.id);
    customRulePacks.push(validation.rulePack);
  });

  return {
    ok: errors.length === 0 || customRulePacks.length > 0,
    customRulePacks,
    errors,
    skipped,
  };
}

function slugify(value) {
  return String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "rule-pack";
}

function clonePlain(value) {
  return value === null || value === undefined ? value : JSON.parse(JSON.stringify(value));
}
