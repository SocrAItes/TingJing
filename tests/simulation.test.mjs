import assert from "node:assert/strict";
import { analyzeStrategy, mergeRuleConfig, STRATEGY_MODES } from "../src/mahjong/strategy.mjs";
import {
  buildUnknownTilePool,
  chooseDiscardDuringSimulation,
  simulateCandidateDiscard,
  simulateDiscardOptions,
} from "../src/mahjong/simulation.mjs";
import {
  createSeededRandom,
  sampleWithoutReplacement,
  shuffleWithSeed,
} from "../src/mahjong/random.mjs";
import { calculateExpectedValue } from "../src/mahjong/ev.mjs";
import { countsFromIds } from "../src/mahjong/tiles.mjs";

const rules = mergeRuleConfig({ allowChickenHand: true, minFan: 0 });

const rngA = createSeededRandom(17);
const rngB = createSeededRandom(17);
const rngC = createSeededRandom(18);
assert.deepEqual(
  Array.from({ length: 5 }, () => rngA()),
  Array.from({ length: 5 }, () => rngB()),
  "same seed should produce the same random sequence",
);
assert.notDeepEqual(
  Array.from({ length: 5 }, () => rngB()),
  Array.from({ length: 5 }, () => rngC()),
  "different seeds should produce different random sequences",
);
assert.deepEqual(
  shuffleWithSeed([1, 2, 3, 4, 5], createSeededRandom(99)),
  shuffleWithSeed([1, 2, 3, 4, 5], createSeededRandom(99)),
  "shuffle should be deterministic with the same seed",
);
const sample = sampleWithoutReplacement(["a", "a", "b"], 5, createSeededRandom(7));
assert.equal(sample.length, 3, "sample should not draw more items than the pool contains");

const selfPong = { owner: "self", type: "pong", tiles: ["C", "C", "C"], open: true };
const opponentPong = { owner: "left", type: "pong", tiles: ["7m", "7m", "7m"], open: true };
const oneMeldWin = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 8, 8]);
const tableState = {
  melds: [selfPong],
  myDiscards: [3],
  opponents: [
    { id: "left", discards: [4], melds: [opponentPong] },
    { id: "opposite", discards: [5], melds: [] },
    { id: "right", discards: [6], melds: [] },
  ],
};

const unknown = buildUnknownTilePool({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
});
assert.equal(unknown.errors.length, 0, "valid visible information should build unknown pool");
assert.equal(unknown.counts[31], 1, "own exposed dragon pong should be deducted from the pool");
assert.equal(unknown.counts[6], 0, "opponent exposed 7m pong plus right discard should exhaust 7m");
assert.equal(unknown.counts[3], 3, "own discard should be deducted from unknown pool");

const overflowPool = buildUnknownTilePool({
  concealedHand: countsFromIds([8, 8]),
  tableState: { opponents: [{ id: "left", melds: [{ owner: "left", type: "pong", tiles: ["9m", "9m", "9m"], open: true }], discards: [8] }] },
});
assert.ok(overflowPool.errors.length > 0, "five visible copies should be reported as an error");

const candidateResult = simulateCandidateDiscard({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidateDiscard: 18,
  simulationConfig: { trials: 80, maxSelfDraws: 4, seed: 1234, discardPolicy: "balanced" },
  candidateStrategyData: { riskScore: 20, legalWaitCount: 1 },
});
assert.equal(candidateResult.trials, 80, "single-candidate simulation should return trial count");
assert.ok(candidateResult.winRate >= 0 && candidateResult.winRate <= 1, "winRate should be bounded");
assert.ok(candidateResult.averageDrawsToWin >= 0, "average draw count should be non-negative");
assert.ok(candidateResult.averageFanOnWin >= 0, "average fan should be non-negative");
assert.equal(candidateResult.errors.length, 0, "valid melded candidate should simulate without errors");

const repeatCandidate = simulateCandidateDiscard({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidateDiscard: 18,
  simulationConfig: { trials: 80, maxSelfDraws: 4, seed: 1234, discardPolicy: "balanced" },
  candidateStrategyData: { riskScore: 20, legalWaitCount: 1 },
});
assert.deepEqual(candidateResult, repeatCandidate, "same seed and state should reproduce simulation output");

const badCandidate = simulateCandidateDiscard({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidateDiscard: 31,
  simulationConfig: { trials: 10, seed: 1 },
});
assert.ok(badCandidate.errors.length > 0, "candidate discard cannot come from exposed melds");

const multi = simulateDiscardOptions({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  candidates: [
    { discardId: 18, riskScore: 10, legalWaitCount: 1 },
    { discardId: 20, riskScore: 80, legalWaitCount: 1 },
  ],
  simulationConfig: { trials: 60, maxSelfDraws: 4, seed: 2026, discardPolicy: "balanced" },
});
assert.equal(multi.results.length, 2, "multi-candidate simulation should return each candidate");
assert.ok(Number.isInteger(multi.bestByWinRate), "bestByWinRate should be present");
assert.ok(Number.isInteger(multi.bestByRiskAdjustedValue), "bestByRiskAdjustedValue should be present");

const lowRiskEv = calculateExpectedValue({ winRate: 0.3, averageFanOnWin: 2, averageDrawsToWin: 3, highFanWinRate: 0.1, riskScore: 10 }, { riskScore: 10 });
const highRiskEv = calculateExpectedValue({ winRate: 0.3, averageFanOnWin: 2, averageDrawsToWin: 3, highFanWinRate: 0.1, riskScore: 90 }, { riskScore: 90 });
assert.ok(lowRiskEv.riskAdjustedValue > highRiskEv.riskAdjustedValue, "high-risk candidate should be EV-penalized");

const fourMeldHand = countsFromIds([8, 8]);
const fourMelds = [
  selfPong,
  { owner: "self", type: "chow", tiles: ["1m", "2m", "3m"], open: true },
  { owner: "self", type: "chow", tiles: ["1p", "2p", "3p"], open: true },
  { owner: "self", type: "chow", tiles: ["1s", "2s", "3s"], open: true },
];
const fourMeldSimulation = simulateCandidateDiscard({
  concealedHand: fourMeldHand,
  selfMelds: fourMelds,
  tableState: { melds: fourMelds },
  ruleConfig: rules,
  candidateDiscard: 8,
  simulationConfig: { trials: 20, maxSelfDraws: 2, seed: 5 },
  candidateStrategyData: { riskScore: 5 },
});
assert.equal(fourMeldSimulation.errors.length, 0, "4 melds + pair can simulate single-tile discard state");

const internalDiscard = chooseDiscardDuringSimulation({
  concealedHand: oneMeldWin,
  selfMelds: [selfPong],
  tableState,
  ruleConfig: rules,
  policy: "defense",
});
assert.notEqual(internalDiscard.discardId, 31, "simulation discard policy should not discard exposed meld tiles");

const strategy = analyzeStrategy(oneMeldWin, {
  rules,
  tableState,
  simulationConfig: { enabled: true, trials: 50, maxSelfDraws: 3, seed: 42, discardPolicy: "balanced" },
});
assert.equal(strategy.ok, true, "strategy should remain valid with simulation enabled");
assert.ok(strategy.simulation, "strategy should expose simulation result");
assert.ok(strategy.candidates.some((candidate) => candidate.simulation), "candidates should receive simulation metrics");
assert.ok(strategy.simulation.explanation.length > 0, "simulation should explain rule-vs-simulation recommendation");
assert.ok(strategy.routes[STRATEGY_MODES.QUICK_WIN], "quick-win route should remain");
assert.ok(strategy.routes[STRATEGY_MODES.BALANCED], "balanced route should remain");
assert.ok(strategy.routes[STRATEGY_MODES.BIG_HAND], "big-hand route should remain");
assert.ok(strategy.routes[STRATEGY_MODES.DEFENSE], "defense route should remain");

const noSimulation = analyzeStrategy(oneMeldWin, { rules, tableState });
assert.equal(noSimulation.simulation, null, "strategy should not require simulation by default");

console.log("simulation tests passed");
