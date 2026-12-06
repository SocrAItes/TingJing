import { normalizeSimulationConfig, buildUnknownTilePool, chooseDiscardDuringSimulation } from "./simulation.mjs";
import { createCache, createCacheKey } from "./cache.mjs";
import { analyzeTileRisk } from "./defense.mjs";
import { calculateExpectedValue, roundMetric } from "./ev.mjs";
import { normalizeMelds } from "./melds.mjs";
import { createSeededRandom, shuffleWithSeed } from "./random.mjs";
import { analyzeWinningHand } from "./scoring.mjs";
import { calculateStandardShanten } from "./shanten.mjs";
import {
  addTile,
  cloneCounts,
  removeTile,
  tileLabel,
} from "./tiles.mjs";

const simulationCache = createCache({ maxEntries: 50 });

export function isWorkerSupported() {
  try {
    return typeof Worker !== "undefined" && typeof Blob !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function";
  } catch {
    return false;
  }
}

export function getSimulationCache() {
  return simulationCache;
}

export function clearSimulationCache() {
  simulationCache.clear();
}

function buildCacheKey(input) {
  const { concealedHand, selfMelds, tableState, ruleConfig, candidates, simulationConfig } = input;
  const sortedCandidates = (candidates || [])
    .map((c) => ({
      discardId: c.discardId ?? c,
      riskScore: c.riskScore ?? 0,
      legalWaitCount: c.legalWaitCount ?? 0,
    }))
    .filter((c) => Number.isInteger(c.discardId))
    .sort((a, b) => a.discardId - b.discardId);
  return createCacheKey({
    concealedHand,
    selfMelds,
    tableState,
    ruleConfig,
    candidates: sortedCandidates,
    config: {
      trials: simulationConfig.trials,
      maxSelfDraws: simulationConfig.maxSelfDraws,
      seed: simulationConfig.seed,
      discardPolicy: simulationConfig.discardPolicy,
    },
  });
}

let activeWorker = null;
let activeRequestId = null;

function terminateWorker() {
  if (activeWorker) {
    try {
      activeWorker.terminate();
    } catch {
      // ignore
    }
    activeWorker = null;
    activeRequestId = null;
  }
}

export function cancelActiveSimulation() {
  terminateWorker();
}

export async function runSimulationAsync({
  concealedHand,
  selfMelds = [],
  tableState = {},
  ruleConfig = {},
  simulationConfig = {},
  candidates = [],
  useWorker = true,
  forceExecutionMode = "auto",
  cacheMode = "auto",
  workerSupported,
  workerFactory,
  onProgress,
  signal,
} = {}) {
  const config = normalizeSimulationConfig(simulationConfig);
  const requestId = "sim-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);

  if (signal?.aborted) {
    return {
      ok: false,
      usedWorker: false,
      cancelled: true,
      cacheHit: false,
      executionMode: null,
      fallbackReason: null,
      durationMs: 0,
      result: null,
      errors: [],
      warnings: ["模拟已取消。"],
    };
  }

  const isForced = forceExecutionMode === "worker" || forceExecutionMode === "fallback";
  const shouldCache = cacheMode !== "bypass" && !isForced;
  const cacheKey = shouldCache || cacheMode === "refresh"
    ? buildCacheKey({ concealedHand, selfMelds, tableState, ruleConfig, candidates, simulationConfig: config })
    : null;

  if (cacheMode === "auto" && !isForced) {
    const cached = simulationCache.get(cacheKey);
    if (cached) {
      return {
        ok: true,
        usedWorker: false,
        cancelled: false,
        cacheHit: true,
        executionMode: "cache",
        fallbackReason: null,
        durationMs: 0,
        result: { ...cached, durationMs: 0, fromCache: true },
        errors: [],
        warnings: ["本次结果来自缓存。"],
      };
    }
  }

  // Check Worker availability (with injected capability)
  const workerAvailable = typeof workerSupported === "function" ? workerSupported() : isWorkerSupported();

  if (forceExecutionMode === "worker" && !workerAvailable) {
    return {
      ok: false,
      usedWorker: false,
      cancelled: false,
      cacheHit: false,
      executionMode: "worker-unavailable",
      fallbackReason: null,
      durationMs: 0,
      result: null,
      errors: ["forceExecutionMode=worker 但 Worker 不可用。"],
      warnings: [],
    };
  }

  // --- forced worker: must try worker, no fallback ---
  if (forceExecutionMode === "worker") {
    try {
      const result = await runWithWorker({ concealedHand, selfMelds, tableState, ruleConfig, candidates, config, requestId, workerFactory, onProgress, signal });
      if (result.cancelled) {
        return { ...result, cacheHit: false, executionMode: "worker", fallbackReason: null };
      }
      return { ...result, cacheHit: false, executionMode: "worker", fallbackReason: null };
    } catch (err) {
      return {
        ok: false,
        usedWorker: false,
        cancelled: false,
        cacheHit: false,
        executionMode: "failed",
        fallbackReason: null,
        durationMs: 0,
        result: null,
        errors: [err.message || String(err)],
        warnings: [],
      };
    }
  }

  // --- forced fallback: must run chunked, no worker ---
  if (forceExecutionMode === "fallback") {
    const result = await runSimulationChunked({
      concealedHand,
      selfMelds,
      tableState,
      ruleConfig,
      candidates,
      simulationConfig: config,
      onProgress,
      signal,
    });
    return { ...result, cacheHit: false, executionMode: "fallback", fallbackReason: "forced" };
  }

  // --- auto mode: try worker first if available, fallback to chunked ---
  if (useWorker && workerAvailable) {
    try {
      const result = await runWithWorker({ concealedHand, selfMelds, tableState, ruleConfig, candidates, config, requestId, workerFactory, onProgress, signal });
      if (result.cancelled) {
        return { ...result, cacheHit: false, executionMode: "worker", fallbackReason: null };
      }
      if (result.ok && result.result && shouldCache) {
        simulationCache.set(cacheKey, result.result);
      }
      if (result.ok && result.result && cacheMode === "refresh" && cacheKey) {
        simulationCache.set(cacheKey, result.result);
      }
      return { ...result, cacheHit: false, executionMode: "worker", fallbackReason: null };
    } catch (err) {
      const fallbackReason = err.message || String(err);
      const result = await runSimulationChunked({
        concealedHand,
        selfMelds,
        tableState,
        ruleConfig,
        candidates,
        simulationConfig: config,
        onProgress,
        signal,
      });
      if (result.ok && result.result && shouldCache) {
        simulationCache.set(cacheKey, result.result);
      }
      if (result.ok && result.result && cacheMode === "refresh" && cacheKey) {
        simulationCache.set(cacheKey, result.result);
      }
      return { ...result, cacheHit: false, executionMode: "fallback", fallbackReason, warnings: [...(result.warnings || []), `Worker 失败: ${fallbackReason}`] };
    }
  }

  // --- auto mode, useWorker=false or worker unavailable: fallback ---
  const result = await runSimulationChunked({
    concealedHand,
    selfMelds,
    tableState,
    ruleConfig,
    candidates,
    simulationConfig: config,
    onProgress,
    signal,
  });
  if (result.ok && result.result && shouldCache) {
    simulationCache.set(cacheKey, result.result);
  }
  if (result.ok && result.result && cacheMode === "refresh" && cacheKey) {
    simulationCache.set(cacheKey, result.result);
  }
  return { ...result, cacheHit: false, executionMode: "fallback", fallbackReason: !workerAvailable ? "worker-unavailable" : null };
}

function runWithWorker({ concealedHand, selfMelds, tableState, ruleConfig, candidates, config, requestId, workerFactory, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    terminateWorker();
    let resolved = false;
    const startTime = Date.now();

    try {
      const scriptUrl = getWorkerScriptUrl();
      if (typeof workerFactory === "function") {
        activeWorker = workerFactory(scriptUrl, { type: "module" });
      } else {
        activeWorker = new Worker(scriptUrl, { type: "module" });
      }
      activeRequestId = requestId;
    } catch (err) {
      reject(err);
      return;
    }

    const totalTrials = config.trials * candidates.length;

    activeWorker.onmessage = (event) => {
      const data = event.data;
      if (data.requestId !== requestId) return;
      if (data.type === "progress" && onProgress) {
        onProgress({ completedTrials: data.completedTrials, totalTrials: data.totalTrials, percent: data.percent, usedWorker: true });
      } else if (data.type === "result") {
        resolved = true;
        terminateWorker();
        resolve({ ok: true, usedWorker: true, cancelled: false, durationMs: Date.now() - startTime, result: data.result, errors: [], warnings: [] });
      } else if (data.type === "error") {
        resolved = true;
        terminateWorker();
        if (data.error === "cancelled") {
          resolve({ ok: false, usedWorker: true, cancelled: true, durationMs: Date.now() - startTime, result: null, errors: [], warnings: ["模拟已取消。"] });
        } else {
          reject(new Error(data.error));
        }
      }
    };

    activeWorker.onerror = (err) => {
      if (!resolved) {
        resolved = true;
        terminateWorker();
        reject(err);
      }
    };

    activeWorker.postMessage({
      type: "runSimulation",
      requestId,
      payload: { concealedHand, selfMelds, tableState, ruleConfig, candidates, simulationConfig: config },
    });

    if (signal) {
      const abortHandler = () => {
        if (!resolved) {
          resolved = true;
          try { activeWorker.postMessage({ type: "cancel" }); } catch { /* ignore */ }
          terminateWorker();
          resolve({ ok: false, usedWorker: true, cancelled: true, durationMs: Date.now() - startTime, result: null, errors: [], warnings: ["模拟已取消。"] });
        }
      };
      if (signal.aborted) {
        abortHandler();
      } else {
        signal.addEventListener("abort", abortHandler, { once: true });
      }
    }
  });
}

function getWorkerScriptUrl() {
  return new URL("./simulationWorker.mjs", import.meta.url).href;
}

export async function runSimulationChunked({
  concealedHand,
  selfMelds = [],
  tableState = {},
  ruleConfig = {},
  candidates = [],
  simulationConfig = {},
  onProgress,
  signal,
} = {}) {
  const config = normalizeSimulationConfig(simulationConfig);
  const startTime = Date.now();
  const melds = normalizeMelds(selfMelds, { owner: "self" });
  const results = [];
  const errors = [];
  let completedTrials = 0;
  const totalTrialsAll = config.trials * candidates.length;
  const batchSize = Math.max(10, Math.min(100, Math.ceil(config.trials / 20)));

  try {
    for (let ci = 0; ci < candidates.length; ci += 1) {
      const candidate = candidates[ci];
      const discardId = candidate.discardId;

      const counts = cloneCounts(concealedHand);
      const unknown = buildUnknownTilePool({ concealedHand: counts, selfMelds: melds, tableState });
      if (unknown.errors.length) {
        errors.push(...unknown.errors.map((e) => `${tileLabel(discardId)}: ${e}`));
        completedTrials = config.trials * (ci + 1);
        continue;
      }

      const afterDiscard = removeTile(counts, discardId);
      const rng = createSeededRandom((config.seed + discardId * 2654435761) >>> 0);
      const maxDraws = Math.min(config.maxSelfDraws, unknown.remainingWallCount ?? unknown.pool.length, unknown.pool.length);
      const wins = [];
      let firstDrawTenpai = 0;

      for (let batchStart = 0; batchStart < config.trials; batchStart += batchSize) {
        if (signal?.aborted) {
          return { ok: false, usedWorker: false, cancelled: true, cacheHit: false, durationMs: Date.now() - startTime, result: null, errors: [], warnings: ["模拟已取消。"] };
        }

        const batchEnd = Math.min(batchStart + batchSize, config.trials);
        for (let trial = batchStart; trial < batchEnd; trial += 1) {
          const trialPool = shuffleWithSeed(unknown.pool, rng);
          let hand = cloneCounts(afterDiscard);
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
                patterns: win.patterns.map((p) => p.label),
              });
              break;
            }

            const discard = chooseDiscardDuringSimulation({
              concealedHand: hand,
              selfMelds: melds,
              tableState,
              ruleConfig,
              policy: config.discardPolicy,
            });
            if (discard.discardId === null) break;
            hand = removeTile(hand, discard.discardId);

            if (drawIndex === 0 && !countedFirstDraw) {
              const shanten = calculateStandardShanten(hand, { fixedMeldCount: melds.length });
              if (shanten === 0) firstDrawTenpai += 1;
              countedFirstDraw = true;
            }
          }
        }

        completedTrials = config.trials * ci + batchEnd;
        if (onProgress) {
          onProgress({
            completedTrials,
            totalTrials: totalTrialsAll,
            percent: Math.round((completedTrials / totalTrialsAll) * 100),
            usedWorker: false,
          });
        }

        await yieldToMainThread();
      }

      const drawNumbers = wins.map((w) => w.drawNumber).sort((a, b) => a - b);
      const fanValues = wins.map((w) => w.totalFan);
      const riskScore = Number(candidate.riskScore ?? analyzeTileRisk(discardId, tableState).riskScore);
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
        chickenWinRate: roundMetric(wins.filter((w) => w.isChickenHand).length / config.trials),
        highFanWinRate: roundMetric(wins.filter((w) => w.totalFan >= 3).length / config.trials),
        tenpaiRateAfterFirstDraw: roundMetric(firstDrawTenpai / config.trials),
        riskScore,
        confidence: confidenceLabel(config.trials),
        errors: [],
        warnings: unknown.warnings,
      };
      const ev = calculateExpectedValue(partialResult, candidate);
      results.push({
        ...partialResult,
        estimatedValue: ev.baseValue,
        riskAdjustedValue: config.includeRiskAdjustment ? ev.riskAdjustedValue : ev.baseValue,
        sampleNotes: [
          `${wins.length} / ${config.trials} 次在 ${maxDraws} 摸内合法胡牌。`,
        ],
      });
    }
  } catch (err) {
    return { ok: false, usedWorker: false, cancelled: false, cacheHit: false, durationMs: Date.now() - startTime, result: null, errors: [err.message || String(err)], warnings: [] };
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

  return {
    ok: true,
    usedWorker: false,
    cancelled: false,
    cacheHit: false,
    durationMs: Date.now() - startTime,
    result: {
      config,
      results: byRiskAdjusted,
      bestByWinRate: byWinRate[0]?.discard ?? null,
      bestByRiskAdjustedValue: byRiskAdjusted[0]?.discard ?? null,
      errors,
      warnings: [],
      durationMs: Date.now() - startTime,
    },
    errors: [],
    warnings: [],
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

function yieldToMainThread() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
