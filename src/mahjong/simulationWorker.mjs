import { normalizeSimulationConfig, buildUnknownTilePool, chooseDiscardDuringSimulation } from "./simulation.mjs";
import { createSeededRandom, shuffleWithSeed } from "./random.mjs";
import { calculateExpectedValue, roundMetric } from "./ev.mjs";
import { analyzeTileRisk } from "./defense.mjs";
import { normalizeMelds } from "./melds.mjs";
import {
  addTile,
  cloneCounts,
  countTiles,
  createEmptyCounts,
  removeTile,
  tileLabel,
} from "./tiles.mjs";
import { analyzeWinningHand } from "./scoring.mjs";
import { calculateStandardShanten } from "./shanten.mjs";

let cancelled = false;
let currentRequestId = null;

function handleRun(data) {
  const { requestId, payload } = data;
  cancelled = false;
  currentRequestId = requestId;
  const { concealedHand, selfMelds, tableState, ruleConfig, candidates, simulationConfig } = payload;
  const config = normalizeSimulationConfig(simulationConfig);
  const melds = normalizeMelds(selfMelds, { owner: "self" });
  const results = [];
  const errors = [];
  const totalTrials = config.trials;
  const batchSize = Math.max(10, Math.min(100, Math.ceil(totalTrials / 20)));
  let completedTrials = 0;
  const startTime = Date.now();

  try {
    for (const candidate of candidates) {
      if (cancelled) {
        postMessage({
          type: "error",
          requestId,
          error: "cancelled",
        });
        return;
      }
      const result = simulateCandidateInWorker({
        concealedHand,
        melds,
        tableState,
        ruleConfig: ruleConfig,
        candidateDiscard: candidate.discardId,
        config,
        candidateStrategyData: candidate,
        requestId,
        batchSize,
        totalTrials,
        onProgress: (trialIndex) => {
          completedTrials += 1;
          if (trialIndex % batchSize === 0 || trialIndex === totalTrials - 1) {
            postMessage({
              type: "progress",
              requestId,
              completedTrials: completedTrials,
              totalTrials: totalTrials * candidates.length,
              percent: Math.round((completedTrials / (totalTrials * candidates.length)) * 100),
            });
          }
        },
      });
      if (result.errors.length) {
        errors.push(...result.errors.map((e) => `${tileLabel(candidate.discardId)}: ${e}`));
      } else {
        results.push(result);
      }
      completedTrials = totalTrials * (results.length + errors.length);
    }
  } catch (err) {
    postMessage({
      type: "error",
      requestId,
      error: err.message || String(err),
    });
    return;
  }

  if (cancelled) {
    postMessage({
      type: "error",
      requestId,
      error: "cancelled",
    });
    return;
  }

  const byWinRate = [...results].sort(
    (a, b) => b.winRate - a.winRate || b.averageFanOnWin - a.averageFanOnWin || a.averageDrawsToWin - b.averageDrawsToWin,
  );
  const byRiskAdjusted = [...results].sort(
    (a, b) => b.riskAdjustedValue - a.riskAdjustedValue || b.winRate - a.winRate || a.riskScore - b.riskScore,
  );
  byRiskAdjusted.forEach((r, i) => {
    r.simulationRank = i + 1;
  });

  postMessage({
    type: "result",
    requestId,
    result: {
      config,
      results: byRiskAdjusted,
      bestByWinRate: byWinRate[0]?.discard ?? null,
      bestByRiskAdjustedValue: byRiskAdjusted[0]?.discard ?? null,
      errors,
      warnings: [],
      durationMs: Date.now() - startTime,
    },
  });
}

function simulateCandidateInWorker({
  concealedHand,
  melds,
  tableState,
  ruleConfig,
  candidateDiscard,
  config,
  candidateStrategyData,
  requestId,
  batchSize,
  totalTrials,
  onProgress,
}) {
  const counts = cloneCounts(concealedHand);
  const unknown = buildUnknownTilePool({ concealedHand: counts, selfMelds: melds, tableState });
  if (unknown.errors.length) {
    return { discard: candidateDiscard, tileId: candidateDiscard, label: tileLabel(candidateDiscard), trials: config.trials, wins: 0, winRate: 0, averageDrawsToWin: 0, medianDrawsToWin: 0, averageFanOnWin: 0, legalWinRate: 0, chickenWinRate: 0, highFanWinRate: 0, tenpaiRateAfterFirstDraw: 0, estimatedValue: 0, riskAdjustedValue: 0, riskScore: 0, confidence: "low", sampleNotes: [], errors: unknown.errors, warnings: unknown.warnings };
  }

  const afterDiscard = removeTile(counts, candidateDiscard);
  const rng = createSeededRandom((config.seed + candidateDiscard * 2654435761) >>> 0);
  const maxDraws = Math.min(config.maxSelfDraws, unknown.remainingWallCount ?? unknown.pool.length, unknown.pool.length);
  const wins = [];
  let firstDrawTenpai = 0;

  for (let trial = 0; trial < totalTrials; trial += 1) {
    if (cancelled) return { discard: candidateDiscard, errors: ["cancelled"] };
    const trialPool = shuffleWithSeed(unknown.pool, rng);
    let hand = cloneCounts(afterDiscard);
    let countedFirstDraw = false;

    for (let drawIndex = 0; drawIndex < maxDraws; drawIndex += 1) {
      const drawTile = trialPool[drawIndex];
      hand = addTile(hand, drawTile);
      const win = analyzeWinningHand(hand, { melds, winBy: "selfDraw", selfDraw: true }, ruleConfig);
      if (win.isWinning && win.isLegalWin) {
        wins.push({ drawNumber: drawIndex + 1, winType: win.winType, winTypeLabel: win.winTypeLabel, totalFan: win.totalFan, isChickenHand: win.isChickenHand, patterns: win.patterns.map((p) => p.label) });
        break;
      }
      const discard = chooseDiscardDuringSimulation({ concealedHand: hand, selfMelds: melds, tableState, ruleConfig, policy: config.discardPolicy });
      if (discard.discardId === null) break;
      hand = removeTile(hand, discard.discardId);
      if (drawIndex === 0 && !countedFirstDraw) {
        const shanten = calculateStandardShanten(hand, { fixedMeldCount: melds.length });
        if (shanten === 0) firstDrawTenpai += 1;
        countedFirstDraw = true;
      }
    }
    if (onProgress) onProgress(trial);
  }

  const drawNumbers = wins.map((w) => w.drawNumber).sort((a, b) => a - b);
  const fanValues = wins.map((w) => w.totalFan);
  const riskScore = Number(candidateStrategyData?.riskScore ?? analyzeTileRisk(candidateDiscard, tableState).riskScore);
  const partialResult = {
    discard: candidateDiscard, tileId: candidateDiscard, label: tileLabel(candidateDiscard),
    trials: config.trials, wins: wins.length,
    winRate: roundMetric(wins.length / config.trials),
    legalWinRate: roundMetric(wins.length / config.trials),
    averageDrawsToWin: average(drawNumbers), medianDrawsToWin: median(drawNumbers),
    averageFanOnWin: average(fanValues),
    chickenWinRate: roundMetric(wins.filter((w) => w.isChickenHand).length / config.trials),
    highFanWinRate: roundMetric(wins.filter((w) => w.totalFan >= 3).length / config.trials),
    tenpaiRateAfterFirstDraw: roundMetric(firstDrawTenpai / config.trials),
    riskScore, confidence: confidenceLabel(config.trials), errors: [], warnings: unknown.warnings,
  };
  const ev = calculateExpectedValue(partialResult, candidateStrategyData);
  return {
    ...partialResult,
    estimatedValue: ev.baseValue,
    riskAdjustedValue: config.includeRiskAdjustment ? ev.riskAdjustedValue : ev.baseValue,
    sampleNotes: [`${wins.length} / ${config.trials} 次在 ${maxDraws} 摸内合法胡牌。`],
  };
}

function average(values) {
  if (!values.length) return 0;
  return roundMetric(values.reduce((s, v) => s + v, 0) / values.length, 2);
}
function median(values) {
  if (!values.length) return 0;
  const m = Math.floor(values.length / 2);
  return values.length % 2 ? values[m] : roundMetric((values[m - 1] + values[m]) / 2, 2);
}
function confidenceLabel(trials) {
  if (trials >= 1000) return "medium";
  if (trials >= 300) return "low";
  return "very-low";
}

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || !data.type) return;
  if (data.type === "runSimulation") {
    handleRun(data);
  } else if (data.type === "cancel") {
    cancelled = true;
    currentRequestId = null;
  }
});
