import { normalizeSimulationConfig, simulateCandidateDiscard, simulateDiscardOptions } from "./simulation.mjs";
import { createCache, createCacheKey } from "./cache.mjs";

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
    .map((c) => c.discardId ?? c)
    .filter(Number.isInteger)
    .sort((a, b) => a - b);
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
  onProgress,
  signal,
} = {}) {
  const config = normalizeSimulationConfig(simulationConfig);
  const requestId = "sim-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  const cacheKey = buildCacheKey({ concealedHand, selfMelds, tableState, ruleConfig, candidates, simulationConfig: config });
  const cached = simulationCache.get(cacheKey);
  if (cached) {
    return {
      ok: true,
      usedWorker: false,
      cancelled: false,
      durationMs: 0,
      result: { ...cached, fromCache: true },
      errors: [],
      warnings: ["本次结果来自缓存。"],
    };
  }

  if (signal?.aborted) {
    return {
      ok: false,
      usedWorker: false,
      cancelled: true,
      durationMs: 0,
      result: null,
      errors: [],
      warnings: ["模拟已取消。"],
    };
  }

  if (useWorker && isWorkerSupported()) {
    try {
      const result = await runWithWorker({ concealedHand, selfMelds, tableState, ruleConfig, candidates, config, requestId, onProgress, signal });
      if (result.cancelled) return result;
      if (result.ok && result.result) {
        simulationCache.set(cacheKey, result.result);
      }
      return result;
    } catch {
      // fallback to chunked
    }
  }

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
  if (result.ok && result.result) {
    simulationCache.set(cacheKey, result.result);
  }
  return result;
}

function runWithWorker({ concealedHand, selfMelds, tableState, ruleConfig, candidates, config, requestId, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    terminateWorker();
    let resolved = false;
    const startTime = Date.now();

    try {
      const scriptUrl = getWorkerScriptUrl();
      activeWorker = new Worker(scriptUrl, { type: "module" });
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
  try {
    const baseUrl = typeof document !== "undefined" ? document.baseURI : "";
    return new URL("./simulationWorker.mjs", baseUrl).href;
  } catch {
    return "./simulationWorker.mjs";
  }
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
  const results = [];
  const errors = [];
  let completedTrials = 0;
  const totalTrialsAll = config.trials * candidates.length;

  try {
    for (let ci = 0; ci < candidates.length; ci += 1) {
      if (signal?.aborted) {
        return { ok: false, usedWorker: false, cancelled: true, durationMs: Date.now() - startTime, result: null, errors: [], warnings: ["模拟已取消。"] };
      }

      const candidate = candidates[ci];
      const result = simulateCandidateDiscard({
        concealedHand,
        selfMelds,
        tableState,
        ruleConfig,
        candidateDiscard: candidate.discardId,
        simulationConfig: config,
        candidateStrategyData: candidate,
      });

      if (result.errors.length) {
        errors.push(...result.errors);
      } else {
        results.push(result);
      }

      completedTrials = config.trials * (ci + 1);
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
  } catch (err) {
    return { ok: false, usedWorker: false, cancelled: false, durationMs: Date.now() - startTime, result: null, errors: [err.message || String(err)], warnings: [] };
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

function yieldToMainThread() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
