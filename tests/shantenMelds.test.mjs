import assert from "node:assert/strict";
import { calculateEffectiveDraws, calculateShanten } from "../src/mahjong/engine.mjs";
import { analyzeWinningHand, analyzeWaits } from "../src/mahjong/scoring.mjs";
import {
  STRATEGY_MODES,
  analyzeStrategy,
  mergeRuleConfig,
} from "../src/mahjong/strategy.mjs";
import { buildVisibleTileCounts } from "../src/mahjong/table.mjs";
import { countsFromIds, createEmptyCounts } from "../src/mahjong/tiles.mjs";
import {
  HAND_PHASES,
  calculateStandardShanten,
  classifyConcealedHandPhase,
  getConcealedHandRequirement,
} from "../src/mahjong/shanten.mjs";
import { calculateUkeireWithMelds } from "../src/mahjong/ukeire.mjs";

const rules = mergeRuleConfig();
const pongC = { owner: "self", type: "pong", tiles: ["C", "C", "C"], open: true };
const chow123m = { owner: "self", type: "chow", tiles: ["1m", "2m", "3m"], open: true };
const chow123p = { owner: "self", type: "chow", tiles: ["1p", "2p", "3p"], open: true };
const chow123s = { owner: "self", type: "chow", tiles: ["1s", "2s", "3s"], open: true };

const noMeldReady = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 31, 31, 31, 8]);
assert.equal(
  calculateStandardShanten(noMeldReady, { fixedMeldCount: 0 }),
  calculateShanten(noMeldReady),
  "no-meld standard shanten should match existing engine",
);
assert.equal(
  calculateUkeireWithMelds({ concealedHand: noMeldReady, selfMelds: [], visibleCounts: noMeldReady, ruleConfig: rules }).remainingCount,
  calculateEffectiveDraws(noMeldReady, noMeldReady).remainingCount,
  "no-meld ukeire should match existing engine",
);
assert.ok(analyzeStrategy(countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 31, 31, 31, 8, 13]), { rules }).candidates.length > 0, "no-meld strategy candidates should remain");

for (const [melds, complete, afterDiscard] of [
  [[pongC], 11, 10],
  [[pongC, chow123m], 8, 7],
  [[pongC, chow123m, chow123p], 5, 4],
  [[pongC, chow123m, chow123p, chow123s], 2, 1],
]) {
  assert.equal(getConcealedHandRequirement({ selfMelds: melds, phase: HAND_PHASES.COMPLETE_HAND }).concealedTileCount, complete);
  assert.equal(getConcealedHandRequirement({ selfMelds: melds, phase: HAND_PHASES.AFTER_DISCARD }).concealedTileCount, afterDiscard);
}
assert.equal(classifyConcealedHandPhase(countsFromIds([0, 1, 2]), [pongC]).isValid, false, "mismatched concealed count should be invalid");

const oneMeldWin = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 8, 8]);
const twoMeldWin = countsFromIds([9, 10, 11, 18, 19, 20, 8, 8]);
const threeMeldWin = countsFromIds([18, 19, 20, 8, 8]);
const fourMeldWin = countsFromIds([8, 8]);
assert.equal(analyzeWinningHand(oneMeldWin, { melds: [pongC] }, rules).isWinning, true, "1 meld + 11 concealed wins");
assert.equal(analyzeWinningHand(twoMeldWin, { melds: [pongC, chow123m] }, rules).isWinning, true, "2 melds + 8 concealed wins");
assert.equal(analyzeWinningHand(threeMeldWin, { melds: [pongC, chow123m, chow123p] }, rules).isWinning, true, "3 melds + 5 concealed wins");
assert.equal(analyzeWinningHand(fourMeldWin, { melds: [pongC, chow123m, chow123p, chow123s] }, rules).isWinning, true, "4 melds + pair wins");

const oneMeldReady = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 8]);
const twoMeldReady = countsFromIds([9, 10, 11, 18, 19, 20, 8]);
const threeMeldReady = countsFromIds([18, 19, 20, 8]);
const fourMeldReady = countsFromIds([8]);
assert.ok(analyzeWaits(oneMeldReady, oneMeldReady, rules, { melds: [pongC] }).waits.length > 0, "1 meld + 10 concealed waits");
assert.ok(analyzeWaits(twoMeldReady, twoMeldReady, rules, { melds: [pongC, chow123m] }).waits.length > 0, "2 melds + 7 concealed waits");
assert.ok(analyzeWaits(threeMeldReady, threeMeldReady, rules, { melds: [pongC, chow123m, chow123p] }).waits.length > 0, "3 melds + 4 concealed waits");
const singleWait = analyzeWaits(fourMeldReady, fourMeldReady, rules, { melds: [pongC, chow123m, chow123p, chow123s] });
assert.equal(singleWait.waits.some((wait) => wait.tileId === 8), true, "4 melds + 1 concealed should find single-pair wait");

assert.equal(calculateStandardShanten(oneMeldReady, { fixedMeldCount: 1 }), 0, "1 meld ready should be tenpai");
assert.equal(calculateStandardShanten(oneMeldWin, { fixedMeldCount: 1 }), -1, "1 meld win should be complete");
assert.equal(calculateStandardShanten(twoMeldReady, { fixedMeldCount: 2 }), 0, "2 melds should not be double-counted");
assert.equal(calculateStandardShanten(fourMeldReady, { fixedMeldCount: 4 }), 0, "4 melds need only one pair");

const tableState = { melds: [pongC], opponents: [{ id: "left", melds: [{ owner: "left", type: "pong", tiles: ["9m", "9m", "9m"], open: true }] }] };
const visible = buildVisibleTileCounts({ hand: oneMeldReady, tableState }).counts;
const blockedUkeire = calculateUkeireWithMelds({
  concealedHand: oneMeldReady,
  selfMelds: [pongC],
  visibleCounts: visible,
  ruleConfig: rules,
});
const ukeire = calculateUkeireWithMelds({
  concealedHand: oneMeldReady,
  selfMelds: [pongC],
  visibleCounts: oneMeldReady,
  ruleConfig: rules,
});
assert.equal(ukeire.shanten, 0, "ukeire should expose meld-aware current shanten");
assert.equal(ukeire.effectiveTiles.every((draw) => draw.remaining > 0), true, "zero-remaining tiles are excluded");
assert.equal(blockedUkeire.effectiveTiles.some((draw) => draw.tileId === 8), false, "opponent meld should remove all 9m waits");
assert.equal(ukeire.effectiveTiles.some((draw) => draw.isWinningDraw), true, "winning draws should be marked");

const strategyWithMeld = analyzeStrategy(oneMeldWin, { rules, tableState: { melds: [pongC] } });
assert.equal(strategyWithMeld.ok, true, "1 meld + 11 concealed should analyze strategy");
assert.equal(strategyWithMeld.candidates.every((candidate) => candidate.meldAware), true, "candidates should be marked meld-aware");
assert.equal(strategyWithMeld.candidates.some((candidate) => candidate.discardId === 31), false, "discard candidates should come only from concealed hand");
assert.ok(strategyWithMeld.candidates.every((candidate) => Number.isInteger(candidate.riskScore)), "candidates should keep risk scoring");
assert.ok(strategyWithMeld.candidates.some((candidate) => candidate.legalWaitCount >= 0), "candidates should expose legal waits");
assert.ok(strategyWithMeld.routes[STRATEGY_MODES.QUICK_WIN], "quick route remains");
assert.ok(strategyWithMeld.routes[STRATEGY_MODES.BALANCED], "balanced route remains");
assert.ok(strategyWithMeld.routes[STRATEGY_MODES.BIG_HAND], "big hand route remains");
assert.ok(strategyWithMeld.routes[STRATEGY_MODES.DEFENSE], "defense route remains");

const noMeldSevenPairs = countsFromIds([0, 0, 1, 1, 2, 2, 3, 3, 9, 9, 10, 10, 11, 11]);
assert.equal(analyzeWinningHand(noMeldSevenPairs, { melds: [] }, rules).winType, "sevenPairs", "dark seven pairs should still work");
assert.equal(analyzeWinningHand(noMeldSevenPairs, { melds: [pongC] }, rules).isWinning, false, "declared meld disables seven pairs");
const noMeldThirteen = countsFromIds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 31]);
assert.equal(analyzeWinningHand(noMeldThirteen, { melds: [pongC] }, rules).isWinning, false, "declared meld disables thirteen orphans");
const quadSevenPairs = countsFromIds([0, 0, 0, 0, 1, 1, 2, 2, 9, 9, 10, 10, 18, 18]);
assert.equal(analyzeWinningHand(quadSevenPairs, { melds: [] }, rules).winType, "sevenPairs", "undeclared quad in concealed hand can count as two pairs");
const concealedKong = { owner: "self", type: "kong", tiles: ["5m", "5m", "5m", "5m"], kongType: "concealed", open: false };
assert.equal(analyzeWinningHand(noMeldSevenPairs, { melds: [concealedKong] }, rules).isWinning, false, "declared concealed kong does not participate in seven pairs");

console.log("melded shanten tests passed");
