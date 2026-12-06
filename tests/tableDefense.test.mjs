import assert from "node:assert/strict";
import { countsFromIds, createEmptyCounts } from "../src/mahjong/tiles.mjs";
import {
  buildVisibleTileCounts,
  createEmptyTableState,
  validateTableState,
} from "../src/mahjong/table.mjs";
import {
  analyzeOpponentIntent,
  analyzeOpponents,
  analyzeTileRisk,
} from "../src/mahjong/defense.mjs";
import {
  STRATEGY_MODES,
  analyzeStrategy,
  mergeRuleConfig,
} from "../src/mahjong/strategy.mjs";
import { validateHand } from "../src/mahjong/engine.mjs";

const hand = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 31, 31]);
const tableState = {
  myDiscards: [8],
  opponents: [
    { id: "left", label: "上家", discards: [3, 4], melds: [] },
    { id: "opposite", label: "对家", discards: [12], melds: [] },
    { id: "right", label: "下家", discards: [18, 19, 0], melds: [{ type: "pong", tiles: [15, 15, 15] }] },
  ],
};

const visible = buildVisibleTileCounts({ hand, tableState });
assert.equal(visible.counts[8], 1, "my discard should be visible");
assert.equal(visible.counts[3], 1, "left discard should be visible");
assert.equal(visible.counts[12], 1, "opposite discard should be visible");
assert.equal(visible.counts[15], 3, "opponent meld should be visible");
assert.equal(visible.remainingCounts[15], 1, "remaining count should deduct opponent meld");

const fourVisibleState = {
  myDiscards: [0],
  opponents: [
    { id: "left", discards: [0], melds: [] },
    { id: "opposite", discards: [0], melds: [] },
    { id: "right", discards: [0], melds: [] },
  ],
};
assert.equal(
  buildVisibleTileCounts({ hand: createEmptyCounts(), tableState: fourVisibleState }).remainingByTile["1m"],
  0,
  "four visible copies should leave zero remaining",
);

const fiveVisibleHand = countsFromIds([0]);
const fiveVisibleState = {
  myDiscards: [0],
  opponents: [
    { id: "left", discards: [0], melds: [] },
    { id: "opposite", discards: [0], melds: [] },
    { id: "right", discards: [0], melds: [] },
  ],
  visibleTiles: [0],
};
assert.equal(validateTableState(fiveVisibleHand, fiveVisibleState).isValid, false, "five visible copies should be invalid");

const validChow = validateTableState(createEmptyCounts(), {
  opponents: [{ id: "left", melds: [{ type: "chow", tiles: ["3m", "4m", "5m"] }] }],
});
assert.equal(validChow.isValid, true, "chow should accept same-suit consecutive suited tiles");

const honorChow = validateTableState(createEmptyCounts(), {
  opponents: [{ id: "left", melds: [{ type: "chow", tiles: ["E", "S", "W"] }] }],
});
assert.equal(honorChow.isValid, false, "honors cannot form chow");

const badChow = validateTableState(createEmptyCounts(), {
  opponents: [{ id: "left", melds: [{ type: "chow", tiles: ["3m", "4m", "5p"] }] }],
});
assert.equal(badChow.isValid, false, "chow must be same suit");

const badPong = validateTableState(createEmptyCounts(), {
  opponents: [{ id: "left", melds: [{ type: "pong", tiles: ["3m", "3m", "4m"] }] }],
});
assert.equal(badPong.isValid, false, "pong must be three identical tiles");

const badKong = validateTableState(createEmptyCounts(), {
  opponents: [{ id: "left", melds: [{ type: "kong", tiles: ["3m", "3m", "3m", "4m"] }] }],
});
assert.equal(badKong.isValid, false, "kong must be four identical tiles");

const lowRisk = analyzeTileRisk("9m", { myDiscards: ["9m"], opponents: [] }, { handCounts: countsFromIds([8, 8]) });
assert.ok(lowRisk.riskScore <= 45, "three visible or genbutsu terminal should be low risk");

const rawMiddle = analyzeTileRisk("5p", createEmptyTableState(), { handCounts: countsFromIds([13]) });
assert.ok(rawMiddle.riskScore >= 60, "raw 3-7 middle tile should be risky");

const genbutsu = analyzeTileRisk("5p", { myDiscards: ["5p"], opponents: [] }, { handCounts: countsFromIds([13]) });
assert.ok(genbutsu.riskScore < rawMiddle.riskScore, "own discard should lower risk");

const flushThreatState = {
  opponents: [
    { id: "left", discards: ["1m", "2s", "3s"], melds: [{ type: "pong", tiles: ["7p", "7p", "7p"] }] },
    { id: "opposite", discards: [], melds: [] },
    { id: "right", discards: [], melds: [] },
  ],
};
const flushRisk = analyzeTileRisk("5p", flushThreatState, { handCounts: countsFromIds([13]) });
assert.ok(flushRisk.riskScore > rawMiddle.riskScore, "flush tendency should increase same-suit raw tile risk");
assert.ok(
  analyzeOpponentIntent(flushThreatState.opponents[0], flushThreatState).likelyPatterns.some(
    (pattern) => pattern.id === "mixed-one-suit",
  ),
  "melds and discards should detect one-suit tendency",
);

const honorThreatState = {
  opponents: [
    { id: "left", discards: [], melds: [{ type: "pong", tiles: ["C", "C", "C"] }] },
    { id: "opposite", discards: [], melds: [] },
    { id: "right", discards: [], melds: [] },
  ],
};
const honorRisk = analyzeTileRisk("F", honorThreatState, { handCounts: countsFromIds([32]) });
assert.ok(honorRisk.riskScore >= 55, "raw honor should be riskier when someone has honor pongs");
assert.ok(
  analyzeOpponentIntent(honorThreatState.opponents[0], honorThreatState).likelyPatterns.some(
    (pattern) => pattern.id === "honor-value",
  ),
  "dragon pong should detect honor value tendency",
);

const allPongsThreat = {
  opponents: [
    {
      id: "left",
      discards: [],
      melds: [
        { type: "pong", tiles: ["7p", "7p", "7p"] },
        { type: "pong", tiles: ["C", "C", "C"] },
      ],
    },
  ],
};
assert.ok(
  analyzeOpponents(allPongsThreat).some((intent) =>
    intent.likelyPatterns.some((pattern) => pattern.id === "all-pongs"),
  ),
  "multiple pongs should detect all-pongs tendency",
);

const strategyHand = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 31, 31, 13]);
const strategy = analyzeStrategy(strategyHand, {
  rules: mergeRuleConfig(),
  tableState: flushThreatState,
});
assert.ok(strategy.routes[STRATEGY_MODES.QUICK_WIN], "quick route should remain");
assert.ok(strategy.routes[STRATEGY_MODES.BALANCED], "balanced route should remain");
assert.ok(strategy.routes[STRATEGY_MODES.BIG_HAND], "big-hand route should remain");
assert.ok(strategy.routes[STRATEGY_MODES.DEFENSE], "defense route should be added");
assert.ok(strategy.candidates[0].riskScore >= 0, "candidate should expose risk score");
assert.ok(strategy.candidates[0].riskLevel, "candidate should expose risk level");
assert.ok(strategy.candidates[0].riskTags.length > 0, "candidate should expose risk tags");
assert.ok(
  strategy.routes[STRATEGY_MODES.DEFENSE].candidate.riskScore <= strategy.routes[STRATEGY_MODES.BALANCED].candidate.riskScore ||
    strategy.routes[STRATEGY_MODES.DEFENSE].candidate.defenseScore >= strategy.routes[STRATEGY_MODES.BALANCED].candidate.defenseScore,
  "defense route should bias toward safer discard",
);
assert.ok(
  findCandidate(strategy, "1s").routeScores[STRATEGY_MODES.BALANCED] >
    findCandidate(strategy, "1p").routeScores[STRATEGY_MODES.BALANCED],
  "balanced route should prefer lower risk when shanten and draws are close",
);
assert.ok(
  strategy.candidates.some((candidate) => candidate.waitAnalysis && candidate.ruleState),
  "v0.6 legal waits and rule state should remain",
);
assert.equal(validateHand(createCountsWithFiveCopies()).ok, false, "max 4 tile validation should remain");

function createCountsWithFiveCopies() {
  const counts = createEmptyCounts();
  counts[0] = 5;
  return counts;
}

function findCandidate(strategy, short) {
  const idByShort = { "1s": 18, "1p": 9 };
  return strategy.candidates.find((candidate) => candidate.discardId === idByShort[short]);
}

console.log("table defense tests passed");
