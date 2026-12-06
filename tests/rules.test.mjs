import assert from "node:assert/strict";
import { countsFromIds, createEmptyCounts } from "../src/mahjong/tiles.mjs";
import { validateHand } from "../src/mahjong/engine.mjs";
import {
  decomposeStandardWin,
  isSevenPairs,
  isThirteenOrphans,
} from "../src/mahjong/patterns.mjs";
import {
  analyzeWaits,
  analyzeWinningHand,
} from "../src/mahjong/scoring.mjs";
import {
  analyzeStrategy,
  mergeRuleConfig,
  STRATEGY_MODES,
} from "../src/mahjong/strategy.mjs";

const rules = mergeRuleConfig();

const standardWin = countsFromIds([0, 0, 0, 9, 10, 11, 18, 19, 20, 21, 22, 23, 8, 8]);
assert.equal(decomposeStandardWin(standardWin).isMatch, true, "standard 4 melds + pair should win");
assert.equal(analyzeWinningHand(standardWin, {}, rules).isWinning, true, "standard win should be winning");

const nonWin = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 28, 8, 13, 14]);
assert.equal(analyzeWinningHand(nonWin, {}, rules).isWinning, false, "non-winning hand should not be a win");

const sevenPairs = countsFromIds([0, 0, 1, 1, 2, 2, 9, 9, 10, 10, 18, 18, 31, 31]);
assert.equal(isSevenPairs(sevenPairs, rules).isMatch, true, "seven pairs should be detected");
const sevenWin = analyzeWinningHand(sevenPairs, {}, rules);
assert.equal(sevenWin.winType, "sevenPairs", "seven pairs should be a win type");
assert.equal(sevenWin.totalFan, rules.fanValues.sevenPairs, "seven pairs should score configured fan");
assert.equal(
  analyzeWinningHand(sevenPairs, {}, mergeRuleConfig({ allowSevenPairs: false })).isWinning,
  false,
  "seven pairs disabled should not be legal winning shape",
);

const thirteen = countsFromIds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 31]);
assert.equal(isThirteenOrphans(thirteen, rules).isMatch, true, "thirteen orphans should be detected");
const thirteenWin = analyzeWinningHand(thirteen, {}, rules);
assert.equal(thirteenWin.winType, "thirteenOrphans", "thirteen orphans should be a win type");
assert.equal(thirteenWin.totalFan, rules.fanValues.thirteenOrphans, "thirteen orphans should score configured fan");
assert.equal(
  analyzeWinningHand(thirteen, {}, mergeRuleConfig({ allowThirteenOrphans: false })).isWinning,
  false,
  "thirteen orphans disabled should not be a winning shape",
);

const chickenWin = countsFromIds([0, 0, 0, 9, 10, 11, 18, 19, 20, 21, 23, 22, 7, 7]);
const chickenAllowed = analyzeWinningHand(chickenWin, {}, mergeRuleConfig({ allowChickenHand: true, minFan: 0 }));
assert.equal(chickenAllowed.isChickenHand, true, "plain no-fan win should be chicken hand");
assert.equal(chickenAllowed.isLegalWin, true, "chicken hand should be legal when allowed and minFan is 0");
assert.equal(
  analyzeWinningHand(chickenWin, {}, mergeRuleConfig({ allowChickenHand: false, minFan: 0 })).isLegalWin,
  false,
  "chicken hand should be illegal when chicken is disabled",
);
assert.equal(
  analyzeWinningHand(chickenWin, {}, mergeRuleConfig({ allowChickenHand: true, minFan: 1 })).isLegalWin,
  false,
  "0 Fan chicken hand should fail minFan 1",
);

const allPongs = countsFromIds([0, 0, 0, 9, 9, 9, 18, 18, 18, 27, 27, 27, 8, 8]);
const allPongsWin = analyzeWinningHand(allPongs, {}, rules);
assert.ok(allPongsWin.patterns.some((pattern) => pattern.id === "all-pongs"), "all pongs should be detected");
assert.ok(allPongsWin.totalFan >= rules.fanValues.allPongs, "all pongs should add fan");

const mixedOneSuit = countsFromIds([0, 1, 2, 3, 4, 5, 6, 7, 8, 27, 27, 27, 31, 31]);
assert.ok(
  analyzeWinningHand(mixedOneSuit, {}, rules).patterns.some((pattern) => pattern.id === "mixed-one-suit"),
  "mixed one suit should be detected",
);

const pureOneSuit = countsFromIds([0, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 1, 1]);
assert.ok(
  analyzeWinningHand(pureOneSuit, {}, rules).patterns.some((pattern) => pattern.id === "pure-one-suit"),
  "pure one suit should be detected",
);

const legalReady = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 21, 22, 23, 8]);
const legalWaits = analyzeWaits(legalReady, legalReady, mergeRuleConfig({ minFan: 1 }));
assert.ok(legalWaits.waits.length > 0, "13-tile ready hand should return waits");
assert.ok(legalWaits.legalWaitCount > 0, "pin hu wait should be legal under minFan 1");
assert.ok(legalWaits.totalRemainingLegal <= legalWaits.totalRemainingAll, "legal remaining should not exceed all remaining");

const illegalReady = countsFromIds([0, 0, 0, 9, 10, 11, 18, 19, 20, 21, 23, 22, 7]);
const illegalWaits = analyzeWaits(illegalReady, illegalReady, mergeRuleConfig({ minFan: 1 }));
assert.ok(illegalWaits.illegalWaitCount > 0, "chicken waits should be identified as illegal under minFan 1");
assert.equal(illegalWaits.legalWaitCount, 0, "pure chicken wait should not be legal under minFan 1");

const fourVisible = createEmptyCounts();
fourVisible[8] = 4;
const blockedWaits = analyzeWaits(legalReady, fourVisible, rules);
assert.equal(blockedWaits.waits.some((wait) => wait.tileId === 8), false, "tile with all 4 visible should not remain as wait");

assert.equal(validateHand(createCountsWithFiveCopies()).ok, false, "max 4 tile validation should remain");

const strictStrategy = analyzeStrategy(addTileForStrategy(illegalReady, 13), {
  rules: mergeRuleConfig({ minFan: 1, allowChickenHand: true }),
});
assert.ok(strictStrategy.routes[STRATEGY_MODES.QUICK_WIN], "quick route should still return");
const quick = strictStrategy.routes[STRATEGY_MODES.QUICK_WIN].candidate;
assert.ok(
  quick.waitAnalysis.legalWaitCount > 0 || quick.routeScores[STRATEGY_MODES.QUICK_WIN] < 75,
  "quick route should not strongly recommend pure illegal chicken waits under minFan 1",
);

const balancedStrategy = analyzeStrategy(addTileForStrategy(legalReady, 13), {
  rules: mergeRuleConfig({ minFan: 1 }),
});
assert.ok(
  balancedStrategy.routes[STRATEGY_MODES.BALANCED].candidate.waitAnalysis.legalWaitCount > 0,
  "balanced route should prefer legal waits when available",
);

const sevenPotentialHand = countsFromIds([0, 0, 1, 1, 2, 2, 9, 9, 10, 10, 18, 31, 32, 33]);
const bigStrategy = analyzeStrategy(sevenPotentialHand, { rules });
assert.ok(
  bigStrategy.routes[STRATEGY_MODES.BIG_HAND].candidate.breakdown.specialWin > 0,
  "big-hand route should reward seven-pairs or special hand potential",
);

assert.ok(bigStrategy.routes[STRATEGY_MODES.QUICK_WIN], "v0.5 quick route shape should remain");
assert.ok(bigStrategy.routes[STRATEGY_MODES.BALANCED], "v0.5 balanced route shape should remain");
assert.ok(bigStrategy.routes[STRATEGY_MODES.BIG_HAND], "v0.5 big-hand route shape should remain");

function createCountsWithFiveCopies() {
  const counts = createEmptyCounts();
  counts[0] = 5;
  return counts;
}

function addTileForStrategy(counts13, tileId) {
  const next = [...counts13];
  next[tileId] += 1;
  return next;
}

console.log("rules tests passed");
