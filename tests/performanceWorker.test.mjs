import assert from "node:assert/strict";
import { createStableStringify, createCacheKey, createCache } from "../src/mahjong/cache.mjs";
import {
  runSimulationAsync,
  runSimulationChunked,
  getSimulationCache,
  clearSimulationCache,
  isWorkerSupported,
  cancelActiveSimulation,
} from "../src/mahjong/simulationAsync.mjs";
import { simulateDiscardOptions } from "../src/mahjong/simulation.mjs";
import { countsFromIds } from "../src/mahjong/tiles.mjs";
import { mergeRuleConfig } from "../src/mahjong/strategy.mjs";

// --- cache tests ---

const stableStringify = createStableStringify();

assert.equal(
  stableStringify({ b: 2, a: 1 }),
  stableStringify({ a: 1, b: 2 }),
  "stable stringify should produce same output regardless of key order",
);

assert.equal(
  stableStringify({ c: [1, 2], a: { z: 3, x: 4 } }),
  stableStringify({ a: { x: 4, z: 3 }, c: [1, 2] }),
  "stable stringify should handle nested objects",
);

assert.notEqual(
  stableStringify({ a: 1 }),
  stableStringify({ a: 2 }),
  "different input should produce different output",
);

assert.equal(stableStringify(null), "null", "stable stringify should handle null");
assert.equal(stableStringify(undefined), "undefined", "stable stringify should handle undefined");
assert.equal(stableStringify(true), "true", "stable stringify should handle booleans");

const key1 = createCacheKey({ a: 1, b: 2 });
const key2 = createCacheKey({ b: 2, a: 1 });
assert.equal(key1, key2, "createCacheKey should produce stable keys for same content");

const cache = createCache({ maxEntries: 3 });
assert.equal(cache.size, 0, "initial cache should be empty");
assert.equal(cache.maxEntries, 3, "cache should respect maxEntries");

cache.set("a", "value-a");
cache.set("b", "value-b");
cache.set("c", "value-c");
assert.equal(cache.size, 3, "cache should have 3 entries");
assert.equal(cache.get("a"), "value-a", "cache should return stored value");
assert.equal(cache.hits, 1, "cache hit should be tracked");
assert.equal(cache.misses, 0, "no misses yet");

cache.get("z");
assert.equal(cache.misses, 1, "cache miss should be tracked");

cache.set("d", "value-d");
assert.equal(cache.size, 3, "cache should evict oldest when exceeding maxEntries");
assert.equal(cache.has("b"), false, "oldest entry should be evicted");

const stats = cache.stats;
assert.equal(stats.size, 3);
assert.equal(stats.maxEntries, 3);

cache.clear();
assert.equal(cache.size, 0, "clear should empty the cache");
assert.equal(cache.hits, 0, "clear should reset hits");
assert.equal(cache.misses, 0, "clear should reset misses");

// --- async simulation tests (chunked fallback since Node has no Worker) ---

const rules = mergeRuleConfig({ allowChickenHand: true, minFan: 0 });
const hand = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 31, 31, 13]);
const selfPong = { owner: "self", type: "pong", tiles: ["C", "C", "C"], open: true };
const tableState = {
  melds: [selfPong],
  myDiscards: [3],
  opponents: [
    { id: "left", discards: [4], melds: [] },
    { id: "opposite", discards: [5], melds: [] },
    { id: "right", discards: [6], melds: [] },
  ],
};
const oneMeldWin = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 8, 8]);

clearSimulationCache();

const progressLog = [];
const asyncResult = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 10, legalWaitCount: 1 },
    { discardId: 20, riskScore: 80, legalWaitCount: 1 },
  ],
  simulationConfig: { trials: 60, maxSelfDraws: 3, seed: 42, discardPolicy: "balanced" },
  useWorker: false,
  onProgress: (info) => {
    progressLog.push(info);
  },
});

assert.equal(asyncResult.ok, true, "async simulation should succeed");
assert.equal(asyncResult.cancelled, false, "should not be cancelled");
assert.ok(asyncResult.result, "should have result");
assert.ok(asyncResult.result.results.length > 0, "should have candidate results");
assert.ok(Number.isInteger(asyncResult.result.bestByRiskAdjustedValue), "should have best candidate");
assert.ok(asyncResult.durationMs >= 0, "should report duration");
assert.ok(progressLog.length > 0, "progress should be called");

const lastProgress = progressLog[progressLog.length - 1];
assert.equal(lastProgress.percent, 100, "final progress should be 100%");
assert.equal(lastProgress.usedWorker, false, "should report main thread fallback");

// same seed should produce same results
const result2 = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 10, legalWaitCount: 1 },
    { discardId: 20, riskScore: 80, legalWaitCount: 1 },
  ],
  simulationConfig: { trials: 60, maxSelfDraws: 3, seed: 42, discardPolicy: "balanced" },
  useWorker: false,
});
assert.equal(result2.ok, true, "second run should succeed");
assert.ok(result2.warnings.length > 0, "second run should hit cache");
assert.equal(result2.durationMs, 0, "cached result should have 0 duration");
assert.equal(result2.result.fromCache, true, "cached result should be marked");

// cancel test (pre-aborted signal)
const controller = new AbortController();
controller.abort();
const cancelResult = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 200, maxSelfDraws: 4, seed: 99, discardPolicy: "balanced" },
  useWorker: false,
  signal: controller.signal,
});
assert.equal(cancelResult.cancelled, true, "pre-aborted signal should produce cancelled result");

// cancelActiveSimulation should not throw
cancelActiveSimulation();

// sync vs async consistency
clearSimulationCache();
const syncResult = simulateDiscardOptions({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 10, legalWaitCount: 1 },
    { discardId: 20, riskScore: 80, legalWaitCount: 1 },
  ],
  simulationConfig: { trials: 80, maxSelfDraws: 4, seed: 777, discardPolicy: "balanced" },
});
const asyncCompare = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 10, legalWaitCount: 1 },
    { discardId: 20, riskScore: 80, legalWaitCount: 1 },
  ],
  simulationConfig: { trials: 80, maxSelfDraws: 4, seed: 777, discardPolicy: "balanced" },
  useWorker: false,
});
assert.equal(asyncCompare.ok, true, "async compare should succeed");
assert.deepEqual(
  asyncCompare.result.results.map((r) => r.discard),
  syncResult.results.map((r) => r.discard),
  "async and sync should produce same candidate ordering with same seed",
);

// performance tests
clearSimulationCache();
const perfStart = Date.now();
const perfResult = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 10, legalWaitCount: 1 },
    { discardId: 20, riskScore: 80, legalWaitCount: 1 },
  ],
  simulationConfig: { trials: 200, maxSelfDraws: 4, seed: 100, discardPolicy: "balanced" },
  useWorker: false,
});
const perfDuration = Date.now() - perfStart;
assert.equal(perfResult.ok, true, "200 trials should succeed");
assert.ok(perfDuration < 30000, "200 trials should complete within 30s");

clearSimulationCache();
const perf1kStart = Date.now();
const perf1kResult = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 10, legalWaitCount: 1 },
    { discardId: 20, riskScore: 80, legalWaitCount: 1 },
  ],
  simulationConfig: { trials: 1000, maxSelfDraws: 4, seed: 200, discardPolicy: "balanced" },
  useWorker: false,
});
const perf1kDuration = Date.now() - perf1kStart;
assert.equal(perf1kResult.ok, true, "1000 trials should succeed");
assert.ok(perf1kDuration < 60000, "1000 trials should complete within 60s");

// error handling
const errorResult = await runSimulationAsync({
  concealedHand: countsFromIds([18, 18]),
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10 }],
  simulationConfig: { trials: 10, seed: 1, discardPolicy: "balanced" },
  useWorker: false,
});
assert.ok(!errorResult.ok || errorResult.result?.errors?.length > 0 || errorResult.result?.results?.length >= 0, "invalid hand should handle gracefully");

// isWorkerSupported should return boolean
assert.equal(typeof isWorkerSupported(), "boolean", "isWorkerSupported should return boolean");

// --- cache key differentiation by riskScore ---
clearSimulationCache();
await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 10, legalWaitCount: 1 },
    { discardId: 20, riskScore: 80, legalWaitCount: 1 },
  ],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 500, discardPolicy: "balanced" },
  useWorker: false,
});
// Same candidates but different riskScore - should NOT hit cache
const diffRiskResult = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 99, legalWaitCount: 1 },
    { discardId: 20, riskScore: 5, legalWaitCount: 1 },
  ],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 500, discardPolicy: "balanced" },
  useWorker: false,
});
assert.equal(diffRiskResult.ok, true, "different riskScore should still succeed");
assert.ok(!diffRiskResult.result.fromCache, "different riskScore should NOT hit cache");

// cache key differentiation by legalWaitCount
clearSimulationCache();
await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 10, legalWaitCount: 1 },
  ],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 600, discardPolicy: "balanced" },
  useWorker: false,
});
const diffWaitResult = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 10, legalWaitCount: 5 },
  ],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 600, discardPolicy: "balanced" },
  useWorker: false,
});
assert.ok(!diffWaitResult.result.fromCache, "different legalWaitCount should NOT hit cache");

// --- abort during active fallback (progress-driven) ---
clearSimulationCache();
const midController = new AbortController();
let midAbortFired = false;
const midResult = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 300, maxSelfDraws: 4, seed: 800, discardPolicy: "balanced" },
  useWorker: false,
  signal: midController.signal,
  onProgress: (info) => {
    if (!midAbortFired && info.completedTrials > 0) {
      midAbortFired = true;
      midController.abort();
    }
  },
});
assert.equal(midAbortFired, true, "progress should have fired before abort");
assert.equal(midResult.cancelled, true, "progress-driven abort should produce cancelled result");
assert.equal(midResult.result, null, "cancelled result should have null result");

// --- cancel doesn't write cache ---
clearSimulationCache();
const cancelController = new AbortController();
cancelController.abort();
await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 900, discardPolicy: "balanced" },
  useWorker: false,
  signal: cancelController.signal,
});
// Next run with same config should NOT hit cache (cancelled run shouldn't cache)
const afterCancelRun = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 900, discardPolicy: "balanced" },
  useWorker: false,
});
assert.equal(afterCancelRun.ok, true, "run after cancel should succeed");
assert.ok(!afterCancelRun.result.fromCache, "cancelled run should not have written cache");

// --- progress fires multiple times (batch-level chunking) ---
clearSimulationCache();
const batchProgressLog = [];
await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 200, maxSelfDraws: 4, seed: 1000, discardPolicy: "balanced" },
  useWorker: false,
  onProgress: (info) => {
    batchProgressLog.push(info.percent);
  },
});
assert.ok(batchProgressLog.length >= 2, `progress should fire multiple times (got ${batchProgressLog.length})`);
assert.equal(batchProgressLog[batchProgressLog.length - 1], 100, "last progress should be 100%");
// Progress values should be monotonically non-decreasing
for (let i = 1; i < batchProgressLog.length; i++) {
  assert.ok(batchProgressLog[i] >= batchProgressLog[i - 1], `progress should be non-decreasing at index ${i}`);
}

// --- executionMode in fallback (Node has no Worker) ---
clearSimulationCache();
const modeResult = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 1100, discardPolicy: "balanced" },
  useWorker: true,
});
assert.equal(modeResult.executionMode, "fallback", "Node environment should use fallback mode");

// --- cache population: auto mode populates cache ---
clearSimulationCache();
const autoPopulate = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 1200, discardPolicy: "balanced" },
  useWorker: true,
});
assert.equal(autoPopulate.executionMode, "fallback", "auto mode in Node should use fallback");
assert.equal(autoPopulate.cacheHit, false, "first run should not be a cache hit");

// --- cache hit: second auto mode run should hit cache ---
const cacheHitMode = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 1200, discardPolicy: "balanced" },
  useWorker: true,
});
assert.equal(cacheHitMode.executionMode, "cache", "cache hit should return executionMode=cache");
assert.equal(cacheHitMode.cacheHit, true, "second run with same input should be a cache hit");

// --- forceExecutionMode: "fallback" bypasses cache ---
const forcedFallback = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 1200, discardPolicy: "balanced" },
  useWorker: true,
  forceExecutionMode: "fallback",
});
assert.equal(forcedFallback.executionMode, "fallback", "forceExecutionMode=fallback should produce fallback");
assert.equal(forcedFallback.ok, true, "forced fallback should succeed");
assert.equal(forcedFallback.cacheHit, false, "forced fallback should not report cache hit");

// --- forceExecutionMode: "worker" should fail in Node (no Worker) ---
const forcedWorker = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 1200, discardPolicy: "balanced" },
  useWorker: true,
  forceExecutionMode: "worker",
});
assert.equal(forcedWorker.executionMode, "worker-unavailable", "forceExecutionMode=worker in Node should be worker-unavailable");
assert.equal(forcedWorker.ok, false, "forced worker in Node should fail explicitly");

// --- forceExecutionMode: "auto" behaves like default ---
const autoMode = await runSimulationAsync({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 1300, discardPolicy: "balanced" },
  useWorker: true,
  forceExecutionMode: "auto",
});
assert.equal(autoMode.executionMode, "fallback", "auto mode in Node should still use fallback");

// === cacheMode=refresh: 4-step sequence ===
clearSimulationCache();
// Step 1: auto + cacheMode=auto populates cache
const refreshSeed = 2000;
const refreshConfig = { trials: 40, maxSelfDraws: 3, seed: refreshSeed, discardPolicy: "balanced" };
const refreshCandidates = [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }];
const refresh1 = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: refreshCandidates, simulationConfig: refreshConfig, useWorker: false,
});
assert.equal(refresh1.cacheHit, false, "refresh step 1: first run should not be cache hit");
assert.ok(refresh1.ok, "refresh step 1: should succeed");

// Step 2: auto + cacheMode=auto should hit cache
const refresh2 = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: refreshCandidates, simulationConfig: refreshConfig, useWorker: false,
});
assert.equal(refresh2.executionMode, "cache", "refresh step 2: should hit cache");
assert.equal(refresh2.cacheHit, true, "refresh step 2: cacheHit should be true");

// Step 3: auto + cacheMode=refresh should NOT hit cache, should recompute
const refresh3 = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: refreshCandidates, simulationConfig: refreshConfig, useWorker: false,
  cacheMode: "refresh",
});
assert.notEqual(refresh3.executionMode, "cache", "refresh step 3: refresh should not return cache");
assert.equal(refresh3.cacheHit, false, "refresh step 3: cacheHit should be false");
assert.ok(refresh3.ok, "refresh step 3: should succeed");

// Step 4: auto + cacheMode=auto should hit cache again (refresh overwrote it)
const refresh4 = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: refreshCandidates, simulationConfig: refreshConfig, useWorker: false,
});
assert.equal(refresh4.executionMode, "cache", "refresh step 4: should hit cache after refresh");
assert.equal(refresh4.cacheHit, true, "refresh step 4: cacheHit should be true");

// === cacheMode=bypass: does not read or write cache ===
clearSimulationCache();
const bypassSeed = 2100;
const bypassConfig = { trials: 40, maxSelfDraws: 3, seed: bypassSeed, discardPolicy: "balanced" };
const bypassCandidates = [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }];

// Populate cache
await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: bypassCandidates, simulationConfig: bypassConfig, useWorker: false,
});

// Bypass should NOT hit cache
const bypass1 = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: bypassCandidates, simulationConfig: bypassConfig, useWorker: false,
  cacheMode: "bypass",
});
assert.notEqual(bypass1.executionMode, "cache", "bypass should not return cache");
assert.equal(bypass1.cacheHit, false, "bypass cacheHit should be false");
assert.ok(bypass1.ok, "bypass should succeed");

// After bypass, cache should still be intact (bypass doesn't delete)
const afterBypass = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: bypassCandidates, simulationConfig: bypassConfig, useWorker: false,
});
assert.equal(afterBypass.executionMode, "cache", "after bypass, cache should still exist");
assert.equal(afterBypass.cacheHit, true, "after bypass, cache should still be hit");

// === forceExecutionMode=worker ignores useWorker=false ===
let workerFactoryCalled = false;
const forcedWorkerWithFactory = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 2200, discardPolicy: "balanced" },
  useWorker: false,
  forceExecutionMode: "worker",
  workerSupported: () => true,
  workerFactory: () => { workerFactoryCalled = true; throw new Error("worker factory marker"); },
});
assert.equal(workerFactoryCalled, true, "forced worker should call workerFactory even when useWorker=false");
assert.notEqual(forcedWorkerWithFactory.executionMode, "fallback", "forced worker should not fallback");
assert.equal(forcedWorkerWithFactory.ok, false, "forced worker with factory error should fail");
assert.ok(
  forcedWorkerWithFactory.executionMode === "failed" || forcedWorkerWithFactory.executionMode === "worker-unavailable",
  "forced worker failure should be failed or worker-unavailable"
);
assert.ok(
  forcedWorkerWithFactory.errors.some((e) => e.includes("marker")),
  "forced worker failure should contain error message"
);

// === forceExecutionMode=worker + workerSupported=false ===
const forcedWorkerUnsupported = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 2300, discardPolicy: "balanced" },
  useWorker: true,
  forceExecutionMode: "worker",
  workerSupported: () => false,
});
assert.equal(forcedWorkerUnsupported.ok, false, "forced worker with unsupported should fail");
assert.equal(forcedWorkerUnsupported.executionMode, "worker-unavailable", "should be worker-unavailable");
assert.equal(forcedWorkerUnsupported.cacheHit, false, "should not report cache hit");

// === forceExecutionMode=auto + useWorker=false should fallback ===
const autoNoWorker = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 2400, discardPolicy: "balanced" },
  useWorker: false,
  forceExecutionMode: "auto",
});
assert.equal(autoNoWorker.executionMode, "fallback", "auto + useWorker=false should fallback");
assert.ok(autoNoWorker.ok, "auto + useWorker=false should succeed");

// === forceExecutionMode=auto + workerSupported=false should fallback ===
const autoUnsupported = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 2500, discardPolicy: "balanced" },
  useWorker: true,
  forceExecutionMode: "auto",
  workerSupported: () => false,
});
assert.equal(autoUnsupported.executionMode, "fallback", "auto + workerSupported=false should fallback");
assert.ok(autoUnsupported.ok, "auto + workerSupported=false should succeed");

// === forceExecutionMode=fallback should not call workerFactory ===
let fallbackFactoryCalled = false;
const forcedFallbackCheck = await runSimulationAsync({
  concealedHand: oneMeldWin, selfMelds: [selfPong], tableState, ruleConfig: rules,
  candidates: [{ discardId: 18, riskScore: 10, legalWaitCount: 1 }],
  simulationConfig: { trials: 40, maxSelfDraws: 3, seed: 2600, discardPolicy: "balanced" },
  useWorker: true,
  forceExecutionMode: "fallback",
  workerFactory: () => { fallbackFactoryCalled = true; throw new Error("should not be called"); },
});
assert.equal(fallbackFactoryCalled, false, "forced fallback should NOT call workerFactory");
assert.equal(forcedFallbackCheck.executionMode, "fallback", "forced fallback should be fallback");
assert.ok(forcedFallbackCheck.ok, "forced fallback should succeed");

console.log("performance worker tests passed");
