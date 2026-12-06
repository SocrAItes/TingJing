import assert from "node:assert/strict";
import { countsFromIds } from "../src/mahjong/tiles.mjs";
import {
  STRATEGY_MODES,
  analyzeStrategy,
  evaluateFanPotential,
  identifyBasicFans,
  mergeRuleConfig,
} from "../src/mahjong/strategy.mjs";

const defaultRules = mergeRuleConfig();

const readyWithFloater = countsFromIds([
  0, 1, 2,
  9, 10, 11,
  18, 19, 20,
  27, 27, 27,
  8,
  13,
]);

const strategy = analyzeStrategy(readyWithFloater, { rules: defaultRules });
assert.equal(strategy.ok, true, "valid 14-tile hand should produce strategy analysis");
assert.ok(strategy.routes[STRATEGY_MODES.QUICK_WIN], "quick-win route should exist");
assert.ok(strategy.routes[STRATEGY_MODES.BALANCED], "balanced route should exist");
assert.ok(strategy.routes[STRATEGY_MODES.BIG_HAND], "big-hand route should exist");
assert.ok(strategy.candidates.length > 0, "discard candidates should be scored");

const firstCandidate = strategy.candidates[0];
assert.ok(firstCandidate.breakdown.speed >= 0, "candidate should expose speed score");
assert.ok(firstCandidate.breakdown.effective >= 0, "candidate should expose effective draw score");
assert.ok(firstCandidate.breakdown.fanPotential >= 0, "candidate should expose fan potential score");
assert.ok(firstCandidate.explanations[STRATEGY_MODES.BALANCED].includes("平衡"), "balanced explanation should be route-specific");

const mixedSuitHand = countsFromIds([
  0, 1, 2,
  3, 4, 5,
  6, 7, 8,
  27, 27,
  31, 31,
]);
const mixedPotential = evaluateFanPotential(mixedSuitHand, defaultRules);
assert.ok(
  mixedPotential.labels.includes("混一色") || mixedPotential.labels.includes("清一色/混一色潜力"),
  "one-suit hand with honors should surface flush potential",
);

const pingHuWin = countsFromIds([
  0, 1, 2,
  9, 10, 11,
  18, 19, 20,
  21, 22, 23,
  8, 8,
]);
const pingFans = identifyBasicFans(pingHuWin, defaultRules);
assert.equal(pingFans.isWinning, true, "standard winning hand should be fan-checkable");
assert.ok(pingFans.names.includes("平胡"), "all-sequence win should identify ping hu");
assert.equal(pingFans.legal, true, "default rules should allow this win");

const chickenLikeWin = countsFromIds([
  0, 1, 2,
  9, 10, 11,
  18, 19, 20,
  27, 27, 27,
  8, 8,
]);
const strictRules = mergeRuleConfig({ allowChickenHand: false, minFan: 1 });
const fanResult = identifyBasicFans(chickenLikeWin, strictRules);
assert.equal(fanResult.legal, true, "value wind triplet should satisfy strict 1 Fan rule");

console.log("strategy tests passed");
