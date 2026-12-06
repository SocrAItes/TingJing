import { analyzeTileRisk } from "./defense.mjs";
import { calculateExpectedValue, roundMetric } from "./ev.mjs";
import { getSuitProfile } from "./patterns.mjs";
import { createSeededRandom, shuffleWithSeed } from "./random.mjs";
import { analyzeWinningHand } from "./scoring.mjs";
import { calculateStandardShanten, getConcealedHandRequirement, HAND_PHASES } from "./shanten.mjs";
import { buildVisibleTileCounts, normalizeTableState } from "./table.mjs";
import {
  TILE_TYPES,
  addTile,
  assertTileId,
  cloneCounts,
  countTiles,
  createEmptyCounts,
  removeTile,
  tileLabel,
} from "./tiles.mjs";
import { normalizeMelds } from "./melds.mjs";

export const defaultSimulationConfig = {
  trials: 1000,
  maxSelfDraws: 6,
  seed: 20260517,
  discardPolicy: "balanced",
  includeRiskAdjustment: true,
  includeFanEstimate: true,
};

export function normalizeSimulationConfig(config = {}) {
  const trials = Math.max(1, Math.min(3000, Number(config.trials ?? defaultSimulationConfig.trials)));
  const maxSelfDraws = Math.max(
    1,
    Math.min(12, Number(config.maxSelfDraws ?? defaultSimulationConfig.maxSelfDraws)),
  );
  const discardPolicy = ["quickWin", "balanced", "bigHand", "defense"].includes(config.discardPolicy)
    ? config.discardPolicy
    : defaultSimulationConfig.discardPolicy;

  return {
    ...defaultSimulationConfig,
    ...config,
    trials: Math.round(trials),
    maxSelfDraws: Math.round(maxSelfDraws),
    discardPolicy,
    seed: Number.isInteger(Number(config.seed)) ? Number(config.seed) : defaultSimulationConfig.seed,
    includeRiskAdjustment: config.includeRiskAdjustment !== false,
    includeFanEstimate: config.includeFanEstimate !== false,
  };
}

export function buildUnknownTilePool({
  concealedHand = createEmptyCounts(),
  selfMelds = null,
  tableState = {},
} = {}) {
  const normalizedTable = normalizeTableState(tableState);
  const tableForCounts = {
    ...normalizedTable,
    melds: selfMelds === null ? normalizedTable.melds : normalizeMelds(selfMelds, { owner: "self" }),
  };
  const visible = buildVisibleTileCounts({ hand: concealedHand, tableState: tableForCounts });
  const errors = [];
  const pool = [];
  const counts = createEmptyCounts();

  visible.counts.forEach((visibleCount, id) => {
    if (visibleCount > 4) {
      errors.push(`${tileLabel(id)} 已知 ${visibleCount} 张，超过 4 张上限。`);
      return;
    }
    const remaining = Math.max(0, 4 - visibleCount);
    counts[id] = remaining;
    for (let index = 0; index < remaining; index += 1) {
      pool.push(id);
    }
  });

  const warnings = [];
  if (Number.isInteger(tableForCounts.remainingWallCount) && tableForCounts.remainingWallCount < pool.length) {
    warnings.push(`已按牌墙剩余 ${tableForCounts.remainingWallCount} 张限制未来抽样深度。`);
  }

  return {
    pool,
    counts,
    total: pool.length,
    visibleCounts: visible.counts,
    remainingWallCount: tableForCounts.remainingWallCount,
    errors,
    warnings,
  };
}

export function simulateCandidateDiscard({
  concealedHand,
  selfMelds = [],
  tableState = {},
  ruleConfig = {},
  candidateDiscard,
  simulationConfig = {},
  candidateStrategyData = {},
} = {}) {
  const config = normalizeSimulationConfig(simulationConfig);
  const melds = normalizeMelds(selfMelds, { owner: "self" });
  const discardId = normalizeCandidateDiscard(candidateDiscard);
  const counts = cloneCounts(concealedHand ?? createEmptyCounts());
  const expected = getConcealedHandRequirement({
    selfMelds: melds,
    phase: HAND_PHASES.BEFORE_DISCARD,
  }).concealedTileCount;
  const errors = [];

  if (countTiles(counts) !== expected) {
    errors.push(`当前 ${melds.length} 组副露需要 ${expected} 张暗手才可模拟候选弃牌。`);
  }
  if (!Number.isInteger(discardId) || counts[discardId] <= 0) {
    errors.push("候选弃牌必须来自当前暗手。");
  }

  const unknown = buildUnknownTilePool({ concealedHand: counts, selfMelds: melds, tableState });
  errors.push(...unknown.errors);
  if (errors.length) {
    return emptySimulationResult(discardId, config, errors, unknown.warnings);
  }

  const afterInitialDiscard = removeTile(counts, discardId);
  const rng = createSeededRandom((config.seed + discardId * 2654435761) >>> 0);
  const maxDraws = Math.min(
    config.maxSelfDraws,
    unknown.remainingWallCount ?? unknown.pool.length,
    unknown.pool.length,
  );
  const wins = [];
  let firstDrawTenpai = 0;

  for (let trial = 0; trial < config.trials; trial += 1) {
    const trialPool = shuffleWithSeed(unknown.pool, rng);
    let hand = cloneCounts(afterInitialDiscard);
    let countedFirstDraw = false;

    for (let drawIndex = 0; drawIndex < maxDraws; drawIndex += 1) {
      const drawTile = trialPool[drawIndex];
      hand = addTile(hand, drawTile);
      const win = analyzeWinningHand(hand, {
        melds,
        winBy: "selfDraw",
        selfDraw: true,
      }, ruleConfig);

      if (win.isWinning && win.isLegalWin) {
        wins.push({
          drawNumber: drawIndex + 1,
          winType: win.winType,
          winTypeLabel: win.winTypeLabel,
          totalFan: win.totalFan,
          isChickenHand: win.isChickenHand,
          patterns: win.patterns.map((pattern) => pattern.label),
        });
        break;
      }

      const discardDuringSim = chooseDiscardDuringSimulation({
        concealedHand: hand,
        selfMelds: melds,
        tableState,
        ruleConfig,
        policy: config.discardPolicy,
      });
      if (discardDuringSim.discardId === null) {
        break;
      }
      hand = removeTile(hand, discardDuringSim.discardId);

      if (drawIndex === 0 && !countedFirstDraw) {
        const shanten = calculateStandardShanten(hand, { fixedMeldCount: melds.length });
        if (shanten === 0) firstDrawTenpai += 1;
        countedFirstDraw = true;
      }
    }
  }

  const drawNumbers = wins.map((win) => win.drawNumber).sort((left, right) => left - right);
  const fanValues = wins.map((win) => win.totalFan);
  const riskScore = Number(candidateStrategyData?.riskScore ?? analyzeTileRisk(discardId, tableState).riskScore);
  const partialResult = {
    discard: discardId,
    tileId: discardId,
    label: tileLabel(discardId),
    trials: config.trials,
    wins: wins.length,
    winRate: roundMetric(wins.length / config.trials),
    legalWinRate: roundMetric(wins.length / config.trials),
    averageDrawsToWin: average(drawNumbers),
    medianDrawsToWin: median(drawNumbers),
    averageFanOnWin: average(fanValues),
    chickenWinRate: roundMetric(wins.filter((win) => win.isChickenHand).length / config.trials),
    highFanWinRate: roundMetric(wins.filter((win) => win.totalFan >= 3).length / config.trials),
    tenpaiRateAfterFirstDraw: roundMetric(firstDrawTenpai / config.trials),
    riskScore,
    confidence: confidenceLabel(config.trials),
    errors: [],
    warnings: unknown.warnings,
  };
  const ev = calculateExpectedValue(partialResult, candidateStrategyData);

  return {
    ...partialResult,
    estimatedValue: ev.baseValue,
    riskAdjustedValue: config.includeRiskAdjustment ? ev.riskAdjustedValue : ev.baseValue,
    sampleNotes: [
      `${wins.length} / ${config.trials} 次在 ${maxDraws} 摸内合法胡牌。`,
      `平均胡牌番数 ${partialResult.averageFanOnWin.toFixed(2)}。`,
      riskScore >= 70
        ? "该弃牌危险度偏高，风险修正后会明显扣分。"
        : "该弃牌风险处于可控区间，风险修正影响有限。",
    ],
  };
}

export function simulateDiscardOptions({
  concealedHand,
  selfMelds = [],
  tableState = {},
  ruleConfig = {},
  candidates = [],
  simulationConfig = {},
} = {}) {
  const config = normalizeSimulationConfig(simulationConfig);
  const errors = [];
  const results = [];

  for (const candidate of candidates) {
    const discardId = normalizeCandidateDiscard(candidate);
    if (!Number.isInteger(discardId)) continue;
    const result = simulateCandidateDiscard({
      concealedHand,
      selfMelds,
      tableState,
      ruleConfig,
      candidateDiscard: discardId,
      simulationConfig: config,
      candidateStrategyData: candidate,
    });
    if (result.errors.length) {
      errors.push(...result.errors.map((error) => `${tileLabel(discardId)}：${error}`));
    } else {
      results.push(result);
    }
  }

  const byWinRate = [...results].sort(
    (left, right) =>
      right.winRate - left.winRate ||
      right.averageFanOnWin - left.averageFanOnWin ||
      left.averageDrawsToWin - right.averageDrawsToWin,
  );
  const byRiskAdjusted = [...results].sort(
    (left, right) =>
      right.riskAdjustedValue - left.riskAdjustedValue ||
      right.winRate - left.winRate ||
      left.riskScore - right.riskScore,
  );

  byRiskAdjusted.forEach((result, index) => {
    result.simulationRank = index + 1;
  });

  return {
    config,
    results: byRiskAdjusted,
    bestByWinRate: byWinRate[0]?.discard ?? null,
    bestByRiskAdjustedValue: byRiskAdjusted[0]?.discard ?? null,
    errors,
    warnings: [],
  };
}

export function chooseDiscardDuringSimulation({
  concealedHand,
  selfMelds = [],
  tableState = {},
  ruleConfig = {},
  policy = "balanced",
} = {}) {
  const counts = cloneCounts(concealedHand ?? createEmptyCounts());
  const melds = normalizeMelds(selfMelds, { owner: "self" });
  let best = null;

  for (let discardId = 0; discardId < 34; discardId += 1) {
    if (counts[discardId] <= 0) continue;
    const afterDiscard = removeTile(counts, discardId);
    const shanten = calculateStandardShanten(afterDiscard, { fixedMeldCount: melds.length });
    const risk = analyzeTileRisk(discardId, tableState, { handCounts: counts });
    const bigHandPotential = estimateBigHandPotential(afterDiscard, melds);
    const score = scoreSimulationDiscard({
      policy,
      shanten,
      riskScore: risk.riskScore,
      bigHandPotential,
    });
    const item = { discardId, score, shanten, riskScore: risk.riskScore };
    if (
      !best ||
      item.score > best.score ||
      (item.score === best.score && item.shanten < best.shanten) ||
      (item.score === best.score && item.shanten === best.shanten && item.riskScore < best.riskScore) ||
      (item.score === best.score && item.shanten === best.shanten && item.riskScore === best.riskScore && item.discardId < best.discardId)
    ) {
      best = item;
    }
  }

  return best ?? { discardId: null, score: 0 };
}

function scoreSimulationDiscard({ policy, shanten, riskScore, bigHandPotential }) {
  const speed = 120 - Math.max(0, shanten) * 34;
  const effective = shanten <= 0 ? 36 : shanten === 1 ? 12 : 0;
  const legalWaits = shanten === 0 ? 30 : 0;
  if (policy === "quickWin") {
    return speed * 1.4 + effective + legalWaits * 0.8 - riskScore * 0.08;
  }
  if (policy === "bigHand") {
    return speed * 0.7 + effective * 0.45 + legalWaits * 0.6 + bigHandPotential * 1.2 - riskScore * 0.12;
  }
  if (policy === "defense") {
    return (100 - riskScore) * 1.5 + speed * 0.55 + legalWaits * 0.35;
  }
  return speed + effective * 0.75 + legalWaits + bigHandPotential * 0.35 - riskScore * 0.22;
}

function estimateBigHandPotential(counts, melds) {
  const meldCounts = createEmptyCounts();
  normalizeMelds(melds).forEach((meld) => {
    meld.tiles.forEach((id) => {
      meldCounts[id] += 1;
    });
  });
  const combined = counts.map((count, id) => count + meldCounts[id]);
  const profile = getSuitProfile(combined);
  const tripletCount =
    counts.filter((count) => count >= 3).length +
    normalizeMelds(melds).filter((meld) => meld.type === "pong" || meld.type === "kong").length;
  let score = 0;
  if (profile.isPureOneSuit) score += 60;
  else if (profile.isMixedOneSuit) score += 48;
  else if (profile.dominantSuitRatio >= 0.68) score += 24;
  score += Math.min(40, tripletCount * 16);
  return score;
}

function normalizeCandidateDiscard(candidateDiscard) {
  const id = typeof candidateDiscard === "object" && candidateDiscard !== null
    ? candidateDiscard.discardId ?? candidateDiscard.tileId ?? candidateDiscard.discard
    : candidateDiscard;
  if (!Number.isInteger(id)) return null;
  assertTileId(id);
  return id;
}

function emptySimulationResult(discardId, config, errors, warnings = []) {
  return {
    discard: Number.isInteger(discardId) ? discardId : null,
    tileId: Number.isInteger(discardId) ? discardId : null,
    label: Number.isInteger(discardId) ? tileLabel(discardId) : "-",
    trials: config.trials,
    wins: 0,
    winRate: 0,
    averageDrawsToWin: 0,
    medianDrawsToWin: 0,
    averageFanOnWin: 0,
    legalWinRate: 0,
    chickenWinRate: 0,
    highFanWinRate: 0,
    tenpaiRateAfterFirstDraw: 0,
    estimatedValue: 0,
    riskAdjustedValue: 0,
    riskScore: 0,
    confidence: "low",
    sampleNotes: [],
    errors,
    warnings,
  };
}

function average(values) {
  if (!values.length) return 0;
  return roundMetric(values.reduce((sum, value) => sum + value, 0) / values.length, 2);
}

function median(values) {
  if (!values.length) return 0;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : roundMetric((values[middle - 1] + values[middle]) / 2, 2);
}

function confidenceLabel(trials) {
  if (trials >= 1000) return "medium";
  if (trials >= 300) return "low";
  return "very-low";
}
