import { countTiles, tileIdFromShort, tileShort } from "./tiles.mjs";
import { STRATEGY_LABELS, STRATEGY_MODES } from "./strategy.mjs";

export const REVIEW_SCHEMA_VERSION = 1;

let reviewSequence = 0;

export function createReviewSnapshot({
  concealedHand,
  selfMelds = [],
  tableState = {},
  ruleConfig = {},
  simulationConfig = {},
  rulePackId = null,
  strategyResult = {},
  simulationResult = null,
  selectedMode = STRATEGY_MODES.BALANCED,
  title = "",
  tags = [],
  note = "",
} = {}) {
  const warnings = [];
  if (!Array.isArray(concealedHand) || concealedHand.length !== 34) {
    warnings.push("缺少有效的 34 位暗手统计，复盘场景可能无法完整还原。");
  }
  if (!strategyResult || typeof strategyResult !== "object") {
    warnings.push("缺少策略分析结果，无法完整对比系统推荐。");
  }

  const strategyCopy = clonePlain(strategyResult) ?? {};
  const simulationCopy = clonePlain(simulationResult ?? strategyCopy.simulation ?? null);
  const autoTags = inferSnapshotTags({
    concealedHand,
    strategyResult: strategyCopy,
    simulationResult: simulationCopy,
    selectedMode,
  });
  const createdAt = new Date().toISOString();

  return {
    id: createId("review"),
    schemaVersion: REVIEW_SCHEMA_VERSION,
    createdAt,
    title: title?.trim() || defaultTitle(strategyCopy, selectedMode),
    tags: mergeTags([...autoTags, ...normalizeTagInput(tags)]),
    note: note ?? "",
    state: {
      concealedHand: cloneCountsOrArray(concealedHand),
      selfMelds: clonePlain(selfMelds) ?? [],
      tableState: clonePlain(tableState) ?? {},
      rulePackId,
      ruleConfig: clonePlain(ruleConfig) ?? {},
      simulationConfig: clonePlain(simulationConfig) ?? {},
    },
    analysis: {
      strategyResult: strategyCopy,
      simulationResult: simulationCopy,
      selectedMode,
    },
    userDecision: {
      discard: null,
      reason: "",
      mode: selectedMode,
    },
    review: {
      grade: null,
      score: null,
      summary: "",
      differences: [],
      missedOpportunities: [],
      riskWarnings: [],
    },
    warnings,
  };
}

export function compareUserDecision(snapshot, userDecision = {}) {
  const strategy = snapshot?.analysis?.strategyResult ?? {};
  const mode = userDecision.mode ?? snapshot?.analysis?.selectedMode ?? STRATEGY_MODES.BALANCED;
  const userDiscard = normalizeDiscard(userDecision.discard);
  const candidates = Array.isArray(strategy.candidates) ? strategy.candidates : [];
  const userCandidate = candidates.find((candidate) => candidate.discardId === userDiscard);
  const modeRecommendation =
    strategy.routes?.[mode]?.candidate ??
    strategy.routes?.[STRATEGY_MODES.BALANCED]?.candidate ??
    candidates[0] ??
    null;
  const simulationBestId = getSimulationBestDiscard(snapshot, strategy);
  const simulationCandidate =
    candidates.find((candidate) => candidate.discardId === simulationBestId) ?? null;

  if (!userCandidate || !modeRecommendation) {
    const comparison = {
      isSameAsRuleRecommendation: false,
      isSameAsSimulationRecommendation: false,
      grade: "unknown",
      score: 0,
      summary: "缺少候选弃牌数据，无法完整判断这次选择。",
      differences: [],
      missedOpportunities: [],
      riskWarnings: [],
      userCandidate: userCandidate ?? null,
      recommendedCandidate: modeRecommendation,
      simulationCandidate,
    };
    comparison.summary = generateReviewSummary(comparison, snapshot);
    return comparison;
  }

  const differences = [];
  const missedOpportunities = [];
  const riskWarnings = [];
  let score = 100;

  const isSameAsRuleRecommendation = userCandidate.discardId === modeRecommendation.discardId;
  const isSameAsSimulationRecommendation =
    simulationCandidate ? userCandidate.discardId === simulationCandidate.discardId : false;

  if (!isSameAsRuleRecommendation) score -= 8;
  const shantenDelta = safeNumber(userCandidate.shantenAfter, 99) - safeNumber(modeRecommendation.shantenAfter, 99);
  if (shantenDelta > 0) {
    const penalty = Math.min(30, shantenDelta * 18);
    score -= penalty;
    differences.push({
      type: "shanten",
      label: "向听差异",
      userValue: userCandidate.shantenAfter,
      recommendedValue: modeRecommendation.shantenAfter,
      explanation: `你的选择比推荐多 ${shantenDelta} 向听。`,
    });
  }

  const effectiveDelta =
    safeNumber(modeRecommendation.actualRemainingCount, 0) - safeNumber(userCandidate.actualRemainingCount, 0);
  if (effectiveDelta >= 4) {
    score -= Math.min(20, Math.ceil(effectiveDelta / 2));
    differences.push({
      type: "effective",
      label: "进张差异",
      userValue: userCandidate.actualRemainingCount,
      recommendedValue: modeRecommendation.actualRemainingCount,
      explanation: `你的选择少了 ${effectiveDelta} 张实际进张。`,
    });
    missedOpportunities.push("错过了更宽的实际进张选择。");
  }

  const legalWaitDelta =
    safeNumber(modeRecommendation.legalWaitRemaining, 0) - safeNumber(userCandidate.legalWaitRemaining, 0);
  if (legalWaitDelta >= 2) {
    score -= Math.min(14, legalWaitDelta * 2);
    differences.push({
      type: "legal-waits",
      label: "合法听口差异",
      userValue: userCandidate.legalWaitRemaining,
      recommendedValue: modeRecommendation.legalWaitRemaining,
      explanation: `你的选择少了 ${legalWaitDelta} 张合法听口剩余。`,
    });
  }

  const riskDelta = safeNumber(userCandidate.riskScore, 0) - safeNumber(modeRecommendation.riskScore, 0);
  if (riskDelta >= 20) {
    score -= Math.min(24, Math.ceil(riskDelta / 2));
    differences.push({
      type: "risk",
      label: "风险差异",
      userValue: userCandidate.riskScore,
      recommendedValue: modeRecommendation.riskScore,
      explanation: "你的选择危险度明显更高。",
    });
    riskWarnings.push(`${userCandidate.discardLabel ?? tileShort(userCandidate.discardId)} 的危险度高于推荐弃牌。`);
  }

  const userEv = candidateEv(userCandidate);
  const recommendedEv = candidateEv(modeRecommendation);
  if (recommendedEv !== null && userEv !== null && recommendedEv - userEv >= 0.06) {
    score -= 10;
    differences.push({
      type: "ev",
      label: "EV 差异",
      userValue: round3(userEv),
      recommendedValue: round3(recommendedEv),
      explanation: "模拟或风险修正后的策略分更偏向系统推荐。",
    });
    missedOpportunities.push("模拟层显示还有更高风险修正 EV 的选择。");
  }

  score = clamp(Math.round(score), 0, 100);
  const grade = gradeFromScore(score, riskDelta, effectiveDelta, shantenDelta);
  const comparison = {
    isSameAsRuleRecommendation,
    isSameAsSimulationRecommendation,
    grade,
    score,
    summary: "",
    differences,
    missedOpportunities: [...new Set(missedOpportunities)],
    riskWarnings: [...new Set(riskWarnings)],
    userCandidate,
    recommendedCandidate: modeRecommendation,
    simulationCandidate,
    mode,
    userDecision: {
      discard: userDiscard,
      reason: userDecision.reason ?? "",
      mode,
    },
  };
  comparison.summary = generateReviewSummary(comparison, snapshot);
  return comparison;
}

export function generateReviewSummary(comparison, snapshot = {}) {
  if (!comparison || comparison.grade === "unknown" || !comparison.userCandidate) {
    return "这条复盘缺少候选弃牌或系统推荐数据，无法完整判断向听、进张、风险和 EV；建议先重新计算当前场景后再生成复盘。";
  }

  const user = comparison.userCandidate;
  const recommended = comparison.recommendedCandidate;
  const modeLabel = STRATEGY_LABELS[comparison.mode] ?? "当前路线";
  const parts = [];
  parts.push(
    `本手你选择打 ${user.discardLabel ?? tileShort(user.discardId)}，${modeLabel}推荐打 ${recommended.discardLabel ?? tileShort(recommended.discardId)}。`,
  );
  parts.push(
    `你的选择向听为 ${formatMetric(user.shantenAfter)}，实际进张 ${formatMetric(user.actualRemainingCount)} 张，合法听口剩余 ${formatMetric(user.legalWaitRemaining)} 张。`,
  );
  parts.push(
    `推荐选择危险度 ${formatMetric(recommended.riskScore)}，你的选择危险度 ${formatMetric(user.riskScore)}。`,
  );

  const userEv = candidateEv(user);
  const recommendedEv = candidateEv(recommended);
  if (userEv !== null || recommendedEv !== null) {
    parts.push(`风险修正 EV：你的选择 ${formatMetric(userEv, 3)}，推荐选择 ${formatMetric(recommendedEv, 3)}。`);
  }

  if (comparison.grade === "excellent") {
    parts.push("整体看，这是很贴近系统判断的选择，速度、合法性和安全性没有明显损失。");
  } else if (comparison.grade === "good") {
    parts.push("这个选择可以接受，但系统推荐在进张、合法听口或风险控制上略占优势。");
  } else if (comparison.grade === "risky") {
    parts.push("这个选择偏冒进；如果对手已经有进攻迹象，建议优先参考防守或平衡路线。");
  } else {
    parts.push("这个选择损失较明显，主要问题集中在向听、进张宽度或危险度。");
  }

  const simulation = comparison.simulationCandidate;
  if (simulation && simulation.discardId !== recommended.discardId) {
    parts.push(
      `模拟推荐为 ${simulation.discardLabel ?? tileShort(simulation.discardId)}，说明规则推荐与未来抽样评估存在分歧，需要结合当局风险决定。`,
    );
  }

  return parts.join("");
}

export function normalizeDiscard(discard) {
  if (discard === null || discard === undefined || discard === "") return null;
  if (Number.isInteger(discard)) return discard;
  return tileIdFromShort(discard);
}

function inferSnapshotTags({ concealedHand, strategyResult, simulationResult, selectedMode }) {
  const tags = [];
  const shanten = strategyResult?.current?.shanten;
  if (shanten === 0) tags.push("听牌");
  if (shanten === 1) tags.push("一向听");
  if (strategyResult?.winAnalysis?.isLegalWin) tags.push("可胡");
  if (selectedMode === STRATEGY_MODES.QUICK_WIN) tags.push("鸡糊");
  if (selectedMode === STRATEGY_MODES.BIG_HAND) tags.push("做大牌");
  if (selectedMode === STRATEGY_MODES.DEFENSE) tags.push("防守");
  if (selectedMode === STRATEGY_MODES.BALANCED) tags.push("平衡");
  if (simulationResult) tags.push("模拟");
  if ((strategyResult?.candidates ?? []).some((candidate) => candidate.riskScore >= 70)) tags.push("高风险");
  const labels = [
    ...(strategyResult?.fanResult?.potential?.labels ?? []),
    ...(strategyResult?.winAnalysis?.patterns ?? []).map((pattern) => pattern.label),
  ].join(" ");
  for (const label of ["混一色", "清一色", "碰碰胡", "七对", "十三幺"]) {
    if (labels.includes(label)) tags.push(label);
  }
  if (Array.isArray(concealedHand) && countTiles(concealedHand) > 0 && tags.length === 0) tags.push("复盘");
  return mergeTags(tags);
}

function defaultTitle(strategyResult, selectedMode) {
  const shanten = strategyResult?.current?.shanten;
  const modeLabel = STRATEGY_LABELS[selectedMode] ?? "平衡路线";
  if (Number.isInteger(shanten)) {
    return `${modeLabel} ${shanten < 0 ? "可胡" : `${shanten} 向听`}场景`;
  }
  return "麻将复盘场景";
}

function getSimulationBestDiscard(snapshot, strategy) {
  const simulation = snapshot?.analysis?.simulationResult ?? strategy?.simulation ?? null;
  return simulation?.bestByRiskAdjustedValue ?? simulation?.bestByWinRate ?? null;
}

function candidateEv(candidate) {
  if (!candidate) return null;
  const value =
    candidate.simulation?.riskAdjustedValue ??
    candidate.riskAdjustedValue ??
    candidate.simulation?.estimatedValue ??
    null;
  return Number.isFinite(value) ? Number(value) : null;
}

function gradeFromScore(score, riskDelta, effectiveDelta, shantenDelta) {
  if (score >= 90 && riskDelta < 20 && shantenDelta <= 0) return "excellent";
  if (score >= 75) return "good";
  if (score >= 55 || riskDelta >= 25 || effectiveDelta >= 4) return "risky";
  return "mistake";
}

function normalizeTagInput(tags) {
  if (Array.isArray(tags)) return tags;
  return String(tags ?? "")
    .split(/[,\s，、]+/)
    .filter(Boolean);
}

function mergeTags(tags) {
  return [...new Set(tags.map((tag) => String(tag).trim()).filter(Boolean))].slice(0, 12);
}

function cloneCountsOrArray(value) {
  return Array.isArray(value) ? [...value] : [];
}

function clonePlain(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function createId(prefix) {
  reviewSequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${reviewSequence.toString(36)}`;
}

function safeNumber(value, fallback) {
  return Number.isFinite(value) ? Number(value) : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function formatMetric(value, digits = 0) {
  if (!Number.isFinite(value)) return "-";
  return digits > 0 ? Number(value).toFixed(digits) : String(value);
}
