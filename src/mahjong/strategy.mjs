import {
  estimateStructureLoss,
  formatShanten,
  validateHand,
} from "./engine.mjs";
import { DEFAULT_RULE_CONFIG, normalizeRuleConfig } from "./rules.mjs";
import { THIRTEEN_ORPHAN_IDS, getSuitProfile } from "./patterns.mjs";
import { analyzeWaits, analyzeWinningHand, makeVisibleCounts } from "./scoring.mjs";
import {
  buildVisibleTileCounts,
  createEmptyTableState,
  estimateRemainingWallCount,
  validateTableState,
} from "./table.mjs";
import { analyzeOpponents, analyzeTileRisk } from "./defense.mjs";
import {
  combineCountsWithMelds,
  getSelfMelds,
  isConcealedHand,
} from "./melds.mjs";
import {
  HAND_PHASES,
  calculateStandardShanten,
  classifyConcealedHandPhase,
  getConcealedHandRequirement,
} from "./shanten.mjs";
import { calculateEffectiveDrawsWithMelds } from "./ukeire.mjs";
import { simulateDiscardOptions } from "./simulation.mjs";
import { cloneCounts, createEmptyCounts, expandCounts, removeTile, sortTileIds, tileLabel } from "./tiles.mjs";

export { DEFAULT_RULE_CONFIG };

export const STRATEGY_MODES = {
  QUICK_WIN: "quickWin",
  BALANCED: "balanced",
  BIG_HAND: "bigHand",
  DEFENSE: "defense",
};

export const STRATEGY_LABELS = {
  [STRATEGY_MODES.QUICK_WIN]: "鸡糊快攻",
  [STRATEGY_MODES.BALANCED]: "平衡胡牌",
  [STRATEGY_MODES.BIG_HAND]: "做大牌",
  [STRATEGY_MODES.DEFENSE]: "防守优先",
};

export function mergeRuleConfig(config = {}) {
  return normalizeRuleConfig(config);
}

export function analyzeStrategy(counts, options = {}) {
  const rules = normalizeRuleConfig(options.rules);
  const extraVisibleCounts = options.extraVisibleCounts ?? createEmptyCounts();
  const tableState = options.tableState ?? createEmptyTableState();
  const selfMelds = getSelfMelds(tableState);
  const context = { ...(options.context ?? {}), melds: selfMelds };
  const validation = validateStrategyHand(counts, selfMelds);

  if (!validation.ok) {
    return failedAnalysis({ rules, validation, errors: validation.errors });
  }

  const tableValidation = validateTableState(validation.counts, tableState);
  if (!tableValidation.isValid) {
    return failedAnalysis({
      rules,
      validation,
      table: {
        state: tableValidation.tableState,
        validation: tableValidation,
        visibleCounts: null,
        opponentIntents: [],
        remainingWallCount: null,
      },
      errors: tableValidation.errors,
    });
  }

  const visibleCounts = options.tableState
    ? buildVisibleTileCounts({ hand: validation.counts, tableState }).counts
    : makeVisibleCounts(validation.counts, extraVisibleCounts);
  const opponentIntents = analyzeOpponents(tableState);
  const currentShanten = calculateStandardShanten(validation.counts, {
    fixedMeldCount: selfMelds.length,
  });
  const effectiveDraws = calculateEffectiveDrawsWithMelds(validation.counts, visibleCounts, rules, context);
  const winAnalysis = analyzeWinningHand(validation.counts, context, rules);
  const phaseInfo = {
    ...validation.phase,
    phaseLabel:
      validation.phase.phase === HAND_PHASES.BEFORE_DISCARD && winAnalysis.isWinning
        ? "胡牌判断"
        : validation.phase.phaseLabel,
    isMeldAware: true,
  };
  const readyTileCount = getConcealedHandRequirement({
    selfMelds,
    phase: HAND_PHASES.AFTER_DISCARD,
  }).concealedTileCount;
  const winningTileCount = getConcealedHandRequirement({
    selfMelds,
    phase: HAND_PHASES.BEFORE_DISCARD,
  }).concealedTileCount;
  const currentWaitAnalysis =
    validation.total === readyTileCount ? analyzeWaits(validation.counts, visibleCounts, rules, context) : null;
  const fanResult = identifyBasicFans(validation.counts, rules, context);
  const candidates =
    validation.total === winningTileCount
      ? buildStrategyCandidates(validation.counts, visibleCounts, rules, context, {
          tableState,
          opponentIntents,
        })
      : [];
  const simulation = maybeRunSimulation({
    counts: validation.counts,
    selfMelds,
    tableState,
    rules,
    candidates,
    options,
  });
  const routes = pickRoutes(candidates);

  return {
    ok: true,
    rules,
    validation,
    table: {
      state: tableValidation.tableState,
      validation: tableValidation,
      visibleCounts,
      opponentIntents,
      remainingWallCount: estimateRemainingWallCount(validation.counts, tableState),
      concealedState: isConcealedHand({ melds: selfMelds }),
      selfMelds,
      expectedReadyTileCount: readyTileCount,
      expectedWinningTileCount: winningTileCount,
      phaseInfo,
    },
    current: {
      shanten: currentShanten,
      effectiveDraws,
      isWinning: winAnalysis.isWinning,
      waitAnalysis: currentWaitAnalysis,
    },
    fanResult,
    winAnalysis,
    candidates,
    routes,
    simulation,
    errors: [],
  };
}

export function identifyBasicFans(counts, rulesInput = {}, context = {}) {
  const rules = normalizeRuleConfig(rulesInput);
  const win = analyzeWinningHand(counts, context, rules);

  if (!win.isWinning) {
    return {
      isWinning: false,
      names: [],
      fan: 0,
      isChickenHand: false,
      legal: false,
      potential: evaluateFanPotential(counts, rules, context),
      reason: "当前尚未胡牌，只显示番型潜力。",
      winType: null,
      winTypeLabel: null,
    };
  }

  return {
    isWinning: true,
    names: win.patterns.map((pattern) => pattern.label),
    fan: win.totalFan,
    isChickenHand: win.isChickenHand,
    legal: win.isLegalWin,
    potential: evaluateFanPotential(counts, rules, context),
    reason: win.legalityReason,
    winType: win.winType,
    winTypeLabel: win.winTypeLabel,
  };
}

export function evaluateFanPotential(counts, rulesInput = {}, context = {}) {
  const rules = normalizeRuleConfig(rulesInput);
  const melds = getSelfMelds(context);
  const combinedCounts = combineCountsWithMelds(counts, melds);
  const flush = getSuitProfile(combinedCounts);
  const pairSlots = counts.reduce((sum, count) => {
    if (count === 4 && rules.sevenPairsAllowsQuadAsTwoPairs) return sum + 2;
    return sum + (count >= 2 ? 1 : 0);
  }, 0);
  const tripletCount =
    counts.filter((count) => count >= 3).length +
    melds.filter((meld) => meld.type === "pong" || meld.type === "kong").length;
  const honorPairCount = combinedCounts.filter((count, id) => id >= 27 && count >= 2).length;
  const orphanUnique = THIRTEEN_ORPHAN_IDS.filter((id) => counts[id] > 0).length;
  const orphanHasPair = THIRTEEN_ORPHAN_IDS.some((id) => counts[id] >= 2);
  const labels = [];
  const notes = [];
  let score = 12;

  if (flush.isPureOneSuit) {
    labels.push("清一色");
    notes.push("全手牌集中在一个花色，没有字牌。");
    score += 48;
  } else if (flush.isMixedOneSuit) {
    labels.push("混一色");
    notes.push("只有一个数字花色并带字牌。");
    score += 38;
  } else if (flush.dominantSuitRatio >= 0.68 && flush.dominantSuitCount >= 7) {
    labels.push("清一色/混一色潜力");
    notes.push("单一花色占比高，保留染手空间。");
    score += 24;
  }

  if (tripletCount >= 2 || pairSlots >= 4) {
    labels.push("碰碰胡潜力");
    notes.push("对子或刻子密度较高。");
    score += tripletCount * 10 + Math.max(0, pairSlots - 2) * 5;
  }

  if (melds.length === 0 && rules.allowSevenPairs && pairSlots >= 4) {
    labels.push("七对潜力");
    notes.push("对子数量已接近七对路线。");
    score += 22;
  }

  if (melds.length === 0 && rules.allowThirteenOrphans && orphanUnique >= 10) {
    labels.push("十三幺潜力");
    notes.push(`幺九字牌已有 ${orphanUnique} 种${orphanHasPair ? "，且已有对子" : ""}。`);
    score += orphanUnique * 3 + (orphanHasPair ? 8 : 0);
  }

  if (honorPairCount > 0) {
    labels.push("风箭牌");
    notes.push("字牌对子或刻子可转役牌/碰碰胡。");
    score += honorPairCount * 7;
  }

  if (labels.length === 0) {
    labels.push(rules.allowChickenHand ? "鸡糊快攻" : "平胡基础");
    notes.push(
      rules.allowChickenHand
        ? "未见明显大牌条件，速度价值更高。"
        : "鸡糊关闭，需要保留至少 1 Fan 的可能。",
    );
    score += rules.allowChickenHand ? 8 : 4;
  }

  return {
    labels: [...new Set(labels)],
    notes,
    score: clamp(Math.round(score), 0, 100),
    pairCount: pairSlots,
    tripletCount,
    flush,
    orphanUnique,
  };
}

function buildStrategyCandidates(counts, visibleCounts, rules, context, defenseContext) {
  const candidates = [];

  for (let discardId = 0; discardId < 34; discardId += 1) {
    if (counts[discardId] === 0) continue;

    const afterDiscard = removeTile(counts, discardId);
    const shantenAfter = calculateStandardShanten(afterDiscard, {
      fixedMeldCount: getSelfMelds(context).length,
    });
    const effectiveDraws = calculateEffectiveDrawsWithMelds(afterDiscard, visibleCounts, rules, context);
    const waitAnalysis = analyzeWaits(afterDiscard, visibleCounts, rules, context);
    const fanPotential = evaluateFanPotential(afterDiscard, rules, context);
    const structureLoss = estimateStructureLoss(counts, discardId);
    const risk = analyzeTileRisk(discardId, defenseContext.tableState, {
      handCounts: counts,
      opponentIntents: defenseContext.opponentIntents,
    });
    const breakdown = scoreCandidateParts({
      shantenAfter,
      effectiveDraws,
      waitAnalysis,
      fanPotential,
      structureLoss,
      riskScore: risk.riskScore,
      rules,
    });
    const routeScores = scoreRoutes(breakdown, rules, waitAnalysis);

    candidates.push({
      discardId,
      discardLabel: tileLabel(discardId),
      shantenAfter,
      effectiveDraws,
      waitAnalysis,
      fanPotential,
      structureLoss,
      riskScore: risk.riskScore,
      riskLevel: risk.riskLevel,
      riskLabel: risk.riskLabel,
      riskTags: risk.tags,
      riskExplanation: risk.explanation,
      defenseScore: breakdown.defense,
      breakdown,
      routeScores,
      effectiveTiles: effectiveDraws.effectiveTiles,
      actualRemainingCount: effectiveDraws.remainingCount,
      legalWaitCount: waitAnalysis.legalWaitCount,
      legalWaitRemaining: waitAnalysis.totalRemainingLegal,
      illegalWaitCount: waitAnalysis.illegalWaitCount,
      quickWinScore: routeScores[STRATEGY_MODES.QUICK_WIN],
      balancedScore: routeScores[STRATEGY_MODES.BALANCED],
      bigHandScore: routeScores[STRATEGY_MODES.BIG_HAND],
      meldAware: true,
      errors: [],
      warnings: [],
      winTypes: [...new Set(waitAnalysis.waits.map((wait) => wait.winTypeLabel))],
      ruleState: describeRuleState(waitAnalysis, rules),
      explanations: Object.fromEntries(
        Object.values(STRATEGY_MODES).map((mode) => [
          mode,
          explainCandidate(mode, {
            discardId,
            shantenAfter,
            effectiveDraws,
            waitAnalysis,
            fanPotential,
            structureLoss,
            breakdown,
            rules,
            risk,
          }),
        ]),
      ),
    });
  }

  return candidates.sort((left, right) => {
    return (
      right.routeScores[STRATEGY_MODES.BALANCED] -
        left.routeScores[STRATEGY_MODES.BALANCED] ||
      left.riskScore - right.riskScore ||
      right.waitAnalysis.totalRemainingLegal - left.waitAnalysis.totalRemainingLegal ||
      left.shantenAfter - right.shantenAfter ||
      right.effectiveDraws.remainingCount - left.effectiveDraws.remainingCount ||
      left.discardId - right.discardId
    );
  });
}

function scoreCandidateParts({
  shantenAfter,
  effectiveDraws,
  waitAnalysis,
  fanPotential,
  structureLoss,
  riskScore,
  rules,
}) {
  const speed = clamp(100 - Math.max(0, shantenAfter) * 28, 0, 100);
  const effective = clamp(effectiveDraws.remainingCount * 4 + effectiveDraws.draws.length * 5, 0, 100);
  const legalWaits = clamp(
    waitAnalysis.totalRemainingLegal * 18 + waitAnalysis.legalWaitCount * 10,
    0,
    100,
  );
  const illegalPenalty = clamp(waitAnalysis.illegalWaitCount * 18, 0, 60);
  const structure = clamp(100 - structureLoss * 12, 0, 100);
  const fanScore = fanPotential.score;
  const specialWin = specialPotentialScore(fanPotential);
  const defense = clamp(100 - riskScore + Math.max(0, 2 - shantenAfter) * 4, 0, 100);
  const ruleFit =
    waitAnalysis.legalWaitCount > 0
      ? 95
      : waitAnalysis.illegalWaitCount > 0
        ? 20
        : rules.allowChickenHand && rules.minFan === 0
          ? 82
          : clamp(fanScore, 20, 82);

  return {
    speed: Math.round(speed),
    effective: Math.round(effective),
    fanPotential: Math.round(fanScore),
    structure: Math.round(structure),
    ruleFit: Math.round(ruleFit),
    legalWaits: Math.round(legalWaits),
    illegalPenalty: Math.round(illegalPenalty),
    specialWin: Math.round(specialWin),
    risk: Math.round(riskScore),
    defense: Math.round(defense),
  };
}

function scoreRoutes(breakdown, rules, waitAnalysis) {
  const chickenPenalty =
    rules.minFan > 0 && waitAnalysis.illegalWaitCount > 0 && waitAnalysis.legalWaitCount === 0
      ? 28
      : 0;

  return {
    [STRATEGY_MODES.QUICK_WIN]: clamp(
      Math.round(
        breakdown.speed * 0.34 +
          breakdown.effective * 0.24 +
          breakdown.legalWaits * 0.29 +
          breakdown.ruleFit * 0.13 -
          chickenPenalty,
      ),
      0,
      100,
    ),
    [STRATEGY_MODES.BALANCED]: clamp(
      Math.round(
        breakdown.speed * 0.24 +
          breakdown.effective * 0.19 +
          breakdown.legalWaits * 0.27 +
          breakdown.fanPotential * 0.16 +
          breakdown.structure * 0.09 +
          breakdown.ruleFit * 0.05 -
          breakdown.illegalPenalty * 0.25 -
          breakdown.risk * 0.18,
      ),
      0,
      100,
    ),
    [STRATEGY_MODES.BIG_HAND]: clamp(
      Math.round(
        breakdown.fanPotential * 0.38 +
          breakdown.specialWin * 0.2 +
          breakdown.structure * 0.14 +
          breakdown.legalWaits * 0.13 +
          breakdown.speed * 0.09 +
          breakdown.effective * 0.06 -
          breakdown.risk * 0.08,
      ),
      0,
      100,
    ),
    [STRATEGY_MODES.DEFENSE]: clamp(
      Math.round(
        breakdown.defense * 0.62 +
          breakdown.structure * 0.13 +
          breakdown.speed * 0.1 +
          breakdown.legalWaits * 0.1 +
          breakdown.ruleFit * 0.05,
      ),
      0,
      100,
    ),
  };
}

function pickRoutes(candidates) {
  const routes = createEmptyRoutes();
  Object.values(STRATEGY_MODES).forEach((mode) => {
    const best = [...candidates].sort((left, right) => {
      return (
        right.routeScores[mode] - left.routeScores[mode] ||
        left.riskScore - right.riskScore ||
        right.waitAnalysis.totalRemainingLegal - left.waitAnalysis.totalRemainingLegal ||
        left.shantenAfter - right.shantenAfter ||
        right.effectiveDraws.remainingCount - left.effectiveDraws.remainingCount
      );
    })[0];
    routes[mode] = best
      ? {
          mode,
          label: STRATEGY_LABELS[mode],
          candidate: best,
          summary: buildRouteSummary(mode, best),
        }
      : null;
  });
  return routes;
}

function maybeRunSimulation({ counts, selfMelds, tableState, rules, candidates, options }) {
  const simulationConfig = options.simulationConfig ?? options.simulation ?? null;
  if (!simulationConfig?.enabled || !candidates.length) {
    return null;
  }

  const simulation = simulateDiscardOptions({
    concealedHand: counts,
    selfMelds,
    tableState,
    ruleConfig: rules,
    candidates,
    simulationConfig,
  });
  const byDiscard = new Map(simulation.results.map((result) => [result.discard, result]));
  candidates.forEach((candidate) => {
    const result = byDiscard.get(candidate.discardId);
    if (!result) return;
    candidate.simulation = result;
    candidate.winRate = result.winRate;
    candidate.averageDrawsToWin = result.averageDrawsToWin;
    candidate.averageFanOnWin = result.averageFanOnWin;
    candidate.riskAdjustedValue = result.riskAdjustedValue;
    candidate.simulationRank = result.simulationRank;
  });

  const ruleBest = candidates[0]?.discardId ?? null;
  const simBest = simulation.bestByRiskAdjustedValue;
  const ruleLabel = ruleBest === null ? "无" : tileLabel(ruleBest);
  const simLabel = simBest === null ? "无" : tileLabel(simBest);

  return {
    ...simulation,
    ruleRecommendation: ruleBest,
    simulationRecommendation: simBest,
    isSameRecommendation: ruleBest !== null && ruleBest === simBest,
    explanation:
      ruleBest === simBest
        ? `规则推荐与模拟推荐一致，均倾向打 ${simLabel}。`
        : `规则推荐偏向打 ${ruleLabel}；模拟结果按未来自摸抽样与风险修正后更倾向打 ${simLabel}。`,
  };
}

function buildRouteSummary(mode, candidate) {
  const waits = candidate.waitAnalysis;
  if (mode === STRATEGY_MODES.QUICK_WIN) {
    return `打 ${candidate.discardLabel} 后为 ${formatShanten(candidate.shantenAfter)}，合法听口 ${waits.legalWaitCount} 种，合法剩余 ${waits.totalRemainingLegal} 张，危险度 ${candidate.riskScore}。`;
  }
  if (mode === STRATEGY_MODES.BIG_HAND) {
    return `打 ${candidate.discardLabel} 保留 ${candidate.fanPotential.labels.join("、")}，特殊牌型分 ${candidate.breakdown.specialWin}，危险度 ${candidate.riskScore}。`;
  }
  if (mode === STRATEGY_MODES.DEFENSE) {
    return `打 ${candidate.discardLabel}，危险度 ${candidate.riskScore}（${candidate.riskLabel}），防守分 ${candidate.defenseScore}。`;
  }
  return `打 ${candidate.discardLabel}，速度 ${candidate.breakdown.speed}、合法听口 ${waits.legalWaitCount}、番型 ${candidate.breakdown.fanPotential}、危险度 ${candidate.riskScore}。`;
}

function explainCandidate(mode, data) {
  const {
    discardId,
    shantenAfter,
    effectiveDraws,
    waitAnalysis,
    fanPotential,
    structureLoss,
    breakdown,
    rules,
    risk,
  } = data;
  const drawText = formatDraws(effectiveDraws);
  const waitText = formatWaits(waitAnalysis);
  const ruleText =
    rules.allowChickenHand && rules.minFan === 0
      ? "当前规则允许 0 Fan 鸡糊，快攻路线可成立。"
      : `当前最低 ${rules.minFan} Fan，单纯鸡糊听口不可胡，需要转为有番路线。`;
  const structureText =
    structureLoss <= 2
      ? "这张牌对现有搭子破坏较小。"
      : structureLoss <= 5
        ? "会损失少量连接，但仍可接受。"
        : "会拆掉较强连接，需要确认收益足够。";

  if (mode === STRATEGY_MODES.QUICK_WIN) {
    return `快攻建议打 ${tileLabel(discardId)}：打后 ${formatShanten(shantenAfter)}，${drawText}${waitText}${ruleText}${risk.riskScore >= 70 ? " 但这张危险度偏高，若对手疑似听牌应转防守。" : ""}`;
  }

  if (mode === STRATEGY_MODES.BIG_HAND) {
    return `大牌路线打 ${tileLabel(discardId)}：保留 ${fanPotential.labels.join("、")}，特殊牌型分 ${breakdown.specialWin}。${waitText}${structureText}${risk.riskScore >= 70 ? " 继续做大牌需要打危险牌，当前不建议强做。" : ""}`;
  }

  if (mode === STRATEGY_MODES.DEFENSE) {
    return `防守建议打 ${tileLabel(discardId)}：危险度 ${risk.riskScore}（${risk.riskLabel}），标签 ${risk.tags.join("、")}。${risk.explanation}`;
  }

  return `平衡建议打 ${tileLabel(discardId)}：打后 ${formatShanten(shantenAfter)}，${drawText}${waitText}番型保留 ${fanPotential.labels.join("、")}，${structureText}${risk.riskScore >= 70 ? " 这张进攻收益不错但危险度偏高，平衡路线已扣分。" : ""}`;
}

function formatDraws(effectiveDraws) {
  if (!effectiveDraws.draws.length) {
    return "暂无直接降向听进张。";
  }
  const drawNames = effectiveDraws.draws
    .slice(0, 8)
    .map((draw) => `${draw.label}${draw.remainingCount}`)
    .join("、");
  return `有效进张 ${drawNames}，实际剩余 ${effectiveDraws.remainingCount} 张。`;
}

function formatWaits(waitAnalysis) {
  if (!waitAnalysis.waits.length) {
    return "";
  }
  return `合法听口 ${waitAnalysis.legalWaitCount} 种，非法听口 ${waitAnalysis.illegalWaitCount} 种。`;
}

function describeRuleState(waitAnalysis, rules) {
  if (!waitAnalysis.waits.length) {
    return "未听牌";
  }
  if (waitAnalysis.legalWaitCount > 0 && waitAnalysis.illegalWaitCount === 0) {
    return "听口均合法";
  }
  if (waitAnalysis.legalWaitCount > 0) {
    return "部分听口合法";
  }
  return rules.minFan > 0 ? "听口不达最低番" : "听口不合法";
}

function specialPotentialScore(fanPotential) {
  const labels = fanPotential.labels.join(" ");
  let score = 0;
  if (labels.includes("七对")) score += 24;
  if (labels.includes("十三幺")) score += 30;
  if (labels.includes("清一色")) score += 28;
  if (labels.includes("混一色")) score += 22;
  if (labels.includes("碰碰胡")) score += 20;
  return clamp(score, 0, 100);
}

function createEmptyRoutes() {
  return {
    [STRATEGY_MODES.QUICK_WIN]: null,
    [STRATEGY_MODES.BALANCED]: null,
    [STRATEGY_MODES.BIG_HAND]: null,
    [STRATEGY_MODES.DEFENSE]: null,
  };
}

function failedAnalysis({ rules, validation, table = null, errors }) {
  return {
    ok: false,
    rules,
    validation,
    table,
    current: null,
    fanResult: null,
    winAnalysis: null,
    candidates: [],
    routes: createEmptyRoutes(),
    simulation: null,
    errors,
  };
}

function validateStrategyHand(counts, melds = []) {
  if (!melds.length) {
    const validation = validateHand(counts);
    return {
      ...validation,
      phase: classifyConcealedHandPhase(validation.counts, []),
    };
  }
  const normalizedCounts = Array.from({ length: 34 }, (_, id) =>
    Number.isInteger(counts?.[id]) ? counts[id] : 0,
  );
  const phase = classifyConcealedHandPhase(normalizedCounts, melds);
  const errors = [];

  if (!Array.isArray(counts) || counts.length !== 34) {
    errors.push("暗手统计必须包含 34 种牌。");
  }
  normalizedCounts.forEach((count, id) => {
    if (!Number.isInteger(count) || count < 0) {
      errors.push(`${tileLabel(id)} 的数量必须是非负整数。`);
    }
    if (count > 4) {
      errors.push(`${tileLabel(id)} 超过 4 张。`);
    }
  });
  if (!phase.isValid) {
    errors.push(phase.error);
  }

  return {
    ok: errors.length === 0,
    errors,
    total: phase.total,
    phase,
    sortedTileIds: sortTileIds(expandCounts(normalizedCounts)),
    counts: cloneCounts(normalizedCounts),
  };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
