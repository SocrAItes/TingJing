import { countTiles } from "./tiles.mjs";

export const PRODUCT_UI_MODES = Object.freeze({
  BEGINNER: "beginner",
  EXPERT: "expert",
});

export const PRODUCT_SECTION_IDS = Object.freeze({
  TABLE_STATE: "tableState",
  IMAGE_INPUT: "imageInput",
  SIMULATION: "simulation",
  REVIEW_SAVE: "reviewSave",
  REVIEW_HISTORY: "reviewHistory",
  TRAINING: "training",
  SESSION_REPLAY: "sessionReplay",
  PWA_DATA_CENTER: "pwaDataCenter",
  DATA_IO: "dataIo",
  CANDIDATES: "candidates",
});

export const DEFAULT_UI_MODE = PRODUCT_UI_MODES.BEGINNER;

const MODE_CONFIG = Object.freeze({
  [PRODUCT_UI_MODES.BEGINNER]: {
    id: PRODUCT_UI_MODES.BEGINNER,
    label: "新手模式",
    description: "先看推荐、原因、听口和风险，高级细节默认收起。",
    compactRecommendation: true,
    showExpertMetrics: false,
    defaultCollapsedSections: [
      PRODUCT_SECTION_IDS.TABLE_STATE,
      PRODUCT_SECTION_IDS.SIMULATION,
      PRODUCT_SECTION_IDS.REVIEW_SAVE,
      PRODUCT_SECTION_IDS.REVIEW_HISTORY,
      PRODUCT_SECTION_IDS.TRAINING,
      PRODUCT_SECTION_IDS.SESSION_REPLAY,
      PRODUCT_SECTION_IDS.DATA_IO,
      PRODUCT_SECTION_IDS.CANDIDATES,
    ],
  },
  [PRODUCT_UI_MODES.EXPERT]: {
    id: PRODUCT_UI_MODES.EXPERT,
    label: "专家模式",
    description: "展示四路线、候选评分、模拟 EV、复盘训练和导入导出。",
    compactRecommendation: false,
    showExpertMetrics: true,
    defaultCollapsedSections: [],
  },
});

export function normalizeUiMode(mode) {
  return Object.values(PRODUCT_UI_MODES).includes(mode) ? mode : DEFAULT_UI_MODE;
}

export function getProductModeConfig(mode = DEFAULT_UI_MODE) {
  return clonePlain(MODE_CONFIG[normalizeUiMode(mode)]);
}

export function getCollapsedSectionsForMode(mode = DEFAULT_UI_MODE) {
  return [...MODE_CONFIG[normalizeUiMode(mode)].defaultCollapsedSections];
}

export function getGuideStep({
  handCounts = [],
  tileCount = countTiles(handCounts),
  readyTileCount = 13,
  winningTileCount = 14,
  hasAnalysis = false,
  hasRecommendation = false,
  hasLegalWaits = false,
  simulationStatus = "idle",
  ruleChanged = false,
} = {}) {
  if (ruleChanged) {
    return {
      id: "rules-changed",
      tone: "warn",
      title: "规则已变化",
      message: "请重新计算建议；旧模拟结果已失效。",
      actionLabel: "重新计算",
    };
  }

  if (tileCount === 0) {
    return {
      id: "empty-hand",
      tone: "neutral",
      title: "先录入手牌",
      message: "请先录入 13 或 14 张暗手牌。有副露时按副露后的暗手张数录入。",
      actionLabel: "录入手牌",
    };
  }

  if (tileCount < readyTileCount) {
    const toReady = readyTileCount - tileCount;
    const toDiscard = Math.max(0, winningTileCount - tileCount);
    return {
      id: "not-enough-tiles",
      tone: "warn",
      title: "手牌还不够",
      message: `还差 ${toReady} 张进入听牌分析，或 ${toDiscard} 张进入弃牌建议。`,
      actionLabel: "继续录入",
    };
  }

  if (tileCount > winningTileCount) {
    return {
      id: "too-many-tiles",
      tone: "bad",
      title: "手牌过多",
      message: "当前暗手张数超过此副露状态可计算的上限，请删除多余牌。",
      actionLabel: "删除多余牌",
    };
  }

  if (!hasAnalysis) {
    return {
      id: "ready-to-calculate",
      tone: "good",
      title: "可以计算",
      message: "点击“计算策略建议”，查看推荐弃牌、听口和风险提示。",
      actionLabel: "计算建议",
    };
  }

  if (hasLegalWaits) {
    return {
      id: "tenpai",
      tone: "good",
      title: "已经进入听牌",
      message: "查看可胡牌剩余张数和合法性；最低番规则会影响能不能胡。",
      actionLabel: "查看听口",
    };
  }

  if (hasRecommendation) {
    const simulationHint =
      simulationStatus === "completed"
        ? "模拟已完成，可以比较规则推荐和长期牌效。"
        : "也可以运行快速模拟，比较未来几摸的牌效。";
    return {
      id: "has-recommendation",
      tone: "good",
      title: "已有推荐",
      message: `你可以查看推荐原因、切换策略路线，或保存为复盘。${simulationHint}`,
      actionLabel: simulationStatus === "completed" ? "保存复盘" : "运行快速模拟",
    };
  }

  return {
    id: "analysis-ready",
    tone: "neutral",
    title: "分析完成",
    message: "当前状态没有可弃牌候选，可查看胡牌合法性、听牌详情或调整录入。",
    actionLabel: "查看详情",
  };
}

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}
