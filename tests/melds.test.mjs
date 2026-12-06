import assert from "node:assert/strict";
import { countsFromIds, createEmptyCounts } from "../src/mahjong/tiles.mjs";
import {
  formatMeld,
  isConcealedHand,
  validateConcealedCountForWin,
  validateMeld,
  validateMelds,
} from "../src/mahjong/melds.mjs";
import { analyzeWinningHand, analyzeWaits } from "../src/mahjong/scoring.mjs";
import { buildVisibleTileCounts, validateTableState } from "../src/mahjong/table.mjs";
import { calculateEffectiveDraws } from "../src/mahjong/engine.mjs";
import { analyzeOpponentIntent, analyzeTileRisk } from "../src/mahjong/defense.mjs";
import { STRATEGY_MODES, analyzeStrategy, mergeRuleConfig } from "../src/mahjong/strategy.mjs";

assert.equal(validateMeld({ owner: "self", type: "chow", tiles: ["3m", "4m", "5m"], open: true }).isValid, true, "legal chow should pass");
assert.equal(validateMeld({ owner: "self", type: "chow", tiles: ["E", "S", "W"], open: true }).isValid, false, "honor chow should fail");
assert.equal(validateMeld({ owner: "self", type: "chow", tiles: ["3m", "5m", "6m"], open: true }).isValid, false, "non-consecutive chow should fail");
assert.equal(validateMeld({ owner: "self", type: "chow", tiles: ["3m", "4m", "5p"], open: true }).isValid, false, "mixed-suit chow should fail");
assert.equal(validateMeld({ owner: "self", type: "pong", tiles: ["C", "C", "C"], open: true }).isValid, true, "legal pong should pass");
assert.equal(validateMeld({ owner: "self", type: "pong", tiles: ["C", "C", "F"], open: true }).isValid, false, "bad pong should fail");
assert.equal(validateMeld({ owner: "self", type: "kong", tiles: ["5m", "5m", "5m", "5m"], kongType: "melded", open: true }).isValid, true, "legal kong should pass");
assert.equal(validateMeld({ owner: "self", type: "kong", tiles: ["5m", "5m", "5m", "6m"], kongType: "melded", open: true }).isValid, false, "bad kong should fail");
assert.equal(validateMeld({ owner: "bad", type: "pong", tiles: ["C", "C", "C"], open: true }).isValid, false, "invalid owner should fail");
assert.equal(validateMeld({ owner: "self", type: "pong", tiles: ["C", "C", "C"], open: true, fromPlayer: "bad" }).isValid, false, "invalid fromPlayer should fail");

assert.equal(isConcealedHand({ melds: [] }).isConcealed, true, "no melds should be concealed");
assert.equal(isConcealedHand({ melds: [{ owner: "self", type: "chow", tiles: ["1m", "2m", "3m"], open: true }] }).isConcealed, false, "open chow breaks concealed");
assert.equal(isConcealedHand({ melds: [{ owner: "self", type: "pong", tiles: ["C", "C", "C"], open: true }] }).isConcealed, false, "open pong breaks concealed");
assert.equal(isConcealedHand({ melds: [{ owner: "self", type: "kong", tiles: ["5m", "5m", "5m", "5m"], kongType: "melded", open: true }] }).isConcealed, false, "melded kong breaks concealed");
assert.equal(isConcealedHand({ melds: [{ owner: "self", type: "kong", tiles: ["5m", "5m", "5m", "5m"], kongType: "concealed", open: false }] }).isConcealed, true, "concealed kong preserves concealed");

const pongC = { owner: "self", type: "pong", tiles: ["C", "C", "C"], open: true };
const chow123m = { owner: "self", type: "chow", tiles: ["1m", "2m", "3m"], open: true };
const chow123p = { owner: "self", type: "chow", tiles: ["1p", "2p", "3p"], open: true };
const chow123s = { owner: "self", type: "chow", tiles: ["1s", "2s", "3s"], open: true };

const oneMeldWin = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 8, 8]);
assert.equal(analyzeWinningHand(oneMeldWin, { melds: [pongC] }, mergeRuleConfig()).isWinning, true, "1 meld + 11 concealed should win");

const twoMeldWin = countsFromIds([9, 10, 11, 18, 19, 20, 8, 8]);
assert.equal(analyzeWinningHand(twoMeldWin, { melds: [pongC, chow123m] }, mergeRuleConfig()).isWinning, true, "2 melds + 8 concealed should win");

const fourMeldWin = countsFromIds([8, 8]);
assert.equal(analyzeWinningHand(fourMeldWin, { melds: [pongC, chow123m, chow123p, chow123s] }, mergeRuleConfig()).isWinning, true, "4 melds + pair should win");
assert.equal(validateConcealedCountForWin(countsFromIds([8, 8, 9]), [pongC, chow123m, chow123p, chow123s]).isValid, false, "mismatched concealed count should fail");

const sevenPairs = countsFromIds([0, 0, 1, 1, 2, 2, 9, 9, 10, 10, 18, 18, 31, 31]);
assert.equal(analyzeWinningHand(sevenPairs, { melds: [pongC] }, mergeRuleConfig()).isWinning, false, "open meld should disable seven pairs");
const thirteen = countsFromIds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 31]);
assert.equal(analyzeWinningHand(thirteen, { melds: [pongC] }, mergeRuleConfig()).isWinning, false, "open meld should disable thirteen orphans");

const allPongsWithMeld = countsFromIds([0, 0, 0, 17, 17, 17, 18, 18, 18, 27, 27]);
assert.ok(
  analyzeWinningHand(allPongsWithMeld, { melds: [pongC] }, mergeRuleConfig()).patterns.some((pattern) => pattern.id === "all-pongs"),
  "meld pong should count toward all pongs",
);
const mixedWithMeld = countsFromIds([0, 1, 2, 3, 4, 5, 6, 7, 8, 27, 27]);
assert.ok(
  analyzeWinningHand(mixedWithMeld, { melds: [pongC] }, mergeRuleConfig()).patterns.some((pattern) => pattern.id === "mixed-one-suit"),
  "meld tiles should count toward mixed one suit",
);
const pureWithMeld = countsFromIds([3, 4, 5, 6, 7, 8, 0, 0, 0, 8, 8]);
assert.ok(
  analyzeWinningHand(pureWithMeld, { melds: [chow123m] }, mergeRuleConfig()).patterns.some((pattern) => pattern.id === "pure-one-suit"),
  "meld tiles should count toward pure one suit",
);

const concealedRules = mergeRuleConfig({ concealedAddsFan: true });
assert.equal(
  analyzeWinningHand(oneMeldWin, { melds: [pongC] }, concealedRules).patterns.some((pattern) => pattern.id === "concealed"),
  false,
  "open meld should remove concealed fan",
);
const concealedKong = { owner: "self", type: "kong", tiles: ["5m", "5m", "5m", "5m"], kongType: "concealed", open: false };
const concealedKongWin = countsFromIds([9, 10, 11, 18, 19, 20, 31, 31, 31, 8, 8]);
assert.ok(
  analyzeWinningHand(concealedKongWin, { melds: [concealedKong] }, concealedRules).patterns.some((pattern) => pattern.id === "concealed"),
  "concealed kong should preserve concealed fan",
);

const readyWithMeld = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 8]);
assert.ok(analyzeWaits(readyWithMeld, readyWithMeld, mergeRuleConfig(), { melds: [pongC] }).waits.length > 0, "1 meld + 10 concealed ready should return waits");

const tableWithMelds = { melds: [pongC], opponents: [{ id: "left", melds: [chow123m] }] };
const visible = buildVisibleTileCounts({ hand: createEmptyCounts(), tableState: tableWithMelds });
assert.equal(visible.counts[31], 3, "self meld should be visible");
assert.equal(visible.counts[0], 1, "opponent meld should be visible");
assert.equal(validateTableState(countsFromIds([31, 31]), { melds: [pongC] }).isValid, false, "meld plus hand can exceed four visible copies");

const waitVisibleCounts = buildVisibleTileCounts({ hand: readyWithMeld, tableState: { opponents: [{ id: "left", melds: [{ owner: "left", type: "pong", tiles: ["9m", "9m", "9m"], open: true }] }] } }).counts;
assert.equal(analyzeWaits(readyWithMeld, waitVisibleCounts, mergeRuleConfig(), { melds: [pongC] }).totalRemainingAll, 0, "meld tiles should reduce wait remaining");

const pressureState = {
  opponents: [
    {
      id: "left",
      discards: ["1m", "2s", "3s"],
      melds: [
        { type: "pong", tiles: ["7p", "7p", "7p"], open: true },
        { type: "kong", tiles: ["C", "C", "C", "C"], kongType: "melded", open: true },
        { type: "chow", tiles: ["3p", "4p", "5p"], open: true },
      ],
    },
  ],
};
const intent = analyzeOpponentIntent(pressureState.opponents[0], pressureState);
assert.ok(intent.likelyPatterns.some((pattern) => pattern.id === "all-pongs"), "pong/kong melds should raise all-pongs tendency");
assert.ok(intent.likelyPatterns.some((pattern) => pattern.id === "mixed-one-suit"), "same-suit melds should raise flush tendency");
assert.ok(intent.likelyPatterns.some((pattern) => pattern.id === "near-ready-pressure"), "three melds should raise pressure");
assert.ok(analyzeTileRisk("6p", pressureState, { handCounts: countsFromIds([14]) }).riskScore > analyzeTileRisk("6p", {}, { handCounts: countsFromIds([14]) }).riskScore, "same-suit opponent meld should raise suit risk");
assert.ok(analyzeTileRisk("F", pressureState, { handCounts: countsFromIds([32]) }).riskScore >= 55, "honor meld should raise raw honor risk");

const strategyWithMeld = analyzeStrategy(oneMeldWin, { rules: concealedRules, tableState: { melds: [pongC] } });
assert.ok(strategyWithMeld.routes[STRATEGY_MODES.QUICK_WIN], "quick route should remain with melds");
assert.ok(strategyWithMeld.routes[STRATEGY_MODES.BALANCED], "balanced route should remain with melds");
assert.ok(strategyWithMeld.routes[STRATEGY_MODES.BIG_HAND], "big-hand route should remain with melds");
assert.ok(strategyWithMeld.routes[STRATEGY_MODES.DEFENSE], "defense route should remain with melds");
assert.equal(strategyWithMeld.winAnalysis.patterns.some((pattern) => pattern.id === "concealed"), false, "strategy should not use concealed fan after open meld");
assert.ok(strategyWithMeld.fanResult.potential.labels.includes("混一色") || strategyWithMeld.fanResult.potential.labels.includes("风箭牌"), "big-hand potential should use meld context");
assert.ok(
  analyzeStrategy(oneMeldWin, {
    rules: mergeRuleConfig(),
    tableState: {
      melds: [pongC],
      opponents: [
        {
          id: "left",
          discards: ["1m", "2s", "3s"],
          melds: [
            { type: "pong", tiles: ["7p", "7p", "7p"], open: true },
            { type: "chow", tiles: ["3p", "4p", "5p"], open: true },
            { type: "chow", tiles: ["6s", "7s", "8s"], open: true },
          ],
        },
      ],
    },
  }).candidates.some((candidate) => candidate.riskScore >= 0),
  "strategy should use opponent meld risk",
);

assert.equal(formatMeld(pongC).includes("碰"), true, "formatMeld should label melds");
assert.equal(validateMelds([pongC]).isValid, true, "validateMelds should validate batches");

console.log("melds tests passed");
