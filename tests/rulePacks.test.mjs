import assert from "node:assert/strict";
import {
  DEFAULT_RULE_PACK_ID,
  createCustomRulePack,
  createRuleConfigFromPack,
  deserializeRulePacks,
  getBuiltInRulePacks,
  getRulePackById,
  serializeRulePacks,
  validateRulePack,
} from "../src/mahjong/rulePacks.mjs";
import { countsFromIds } from "../src/mahjong/tiles.mjs";
import { analyzeWinningHand } from "../src/mahjong/scoring.mjs";
import { analyzeStrategy, STRATEGY_MODES } from "../src/mahjong/strategy.mjs";
import { createReviewSnapshot } from "../src/mahjong/review.mjs";
import { createTrainingQuestionFromSnapshot } from "../src/mahjong/training.mjs";
import {
  clearCustomRulePacks,
  createMemoryStorage,
  deleteCustomRulePack,
  deserializeReviewData,
  exportReviewData,
  importReviewData,
  loadCustomRulePacks,
  saveCustomRulePack,
  serializeReviewData,
} from "../src/mahjong/storage.mjs";
import { simulateDiscardOptions } from "../src/mahjong/simulation.mjs";

const builtIns = getBuiltInRulePacks();
assert.ok(builtIns.length >= 4, "should expose built-in rule packs");
assert.equal(new Set(builtIns.map((pack) => pack.id)).size, builtIns.length, "built-in ids should be unique");

const defaultPack = getRulePackById(DEFAULT_RULE_PACK_ID);
assert.ok(defaultPack, "default rule pack should exist");
assert.deepEqual(createRuleConfigFromPack(defaultPack), createRuleConfigFromPack(defaultPack), "default pack should create stable config");

const oneFan = getRulePackById("guangdong-chicken-pinghu-one-fan-beta");
assert.equal(createRuleConfigFromPack(oneFan).minFan, 1, "1 Fan pack should set minFan=1");
const threeFan = getRulePackById("guangdong-three-fan-training-beta");
assert.equal(createRuleConfigFromPack(threeFan).minFan, 3, "3 Fan pack should set minFan=3");
assert.equal(createRuleConfigFromPack(threeFan).allowChickenHand, false, "3 Fan pack should disable chicken hand");
const pushDown = getRulePackById("push-down-hu-training-beta");
assert.equal(createRuleConfigFromPack(pushDown).minFan, 0, "push-down pack should set minFan=0");

assert.equal(validateRulePack({ ...defaultPack, id: "" }).isValid, false, "missing id should fail");
assert.equal(validateRulePack({ ...defaultPack, config: { ...defaultPack.config, minFan: 2 } }).isValid, false, "invalid minFan should fail");
assert.equal(validateRulePack({ ...defaultPack, config: { ...defaultPack.config, flowers: true } }).isValid, false, "flowers=true should fail");
assert.equal(
  validateRulePack({ ...defaultPack, config: { ...defaultPack.config, fanValues: { chickenHand: -1 } } }).isValid,
  false,
  "negative fan value should fail",
);
assert.ok(validateRulePack({ ...defaultPack, futureField: true }).warnings.length > 0, "unknown field should warn");
assert.equal(validateRulePack({ ...defaultPack, category: "custom" }).isValid, false, "custom pack cannot override built-in id");

const chickenWin = countsFromIds([0, 0, 0, 9, 10, 11, 18, 19, 20, 21, 22, 23, 7, 7]);
assert.equal(
  analyzeWinningHand(chickenWin, {}, createRuleConfigFromPack(defaultPack)).isLegalWin,
  true,
  "default pack should allow 0 Fan chicken",
);
assert.equal(
  analyzeWinningHand(chickenWin, {}, createRuleConfigFromPack(oneFan)).isLegalWin,
  false,
  "1 Fan pack should reject 0 Fan chicken",
);
assert.equal(
  analyzeWinningHand(chickenWin, {}, createRuleConfigFromPack(threeFan)).isLegalWin,
  false,
  "3 Fan pack should reject chicken hand",
);

const sevenPairs = countsFromIds([0, 0, 1, 1, 2, 2, 9, 9, 10, 10, 18, 18, 31, 31]);
const noSeven = createCustomRulePack({
  label: "No Seven",
  overrides: { allowSevenPairs: false },
});
assert.equal(
  analyzeWinningHand(sevenPairs, {}, createRuleConfigFromPack(noSeven)).isWinning,
  false,
  "seven-pairs switch should affect winning analysis",
);

const thirteen = countsFromIds([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 31]);
assert.equal(
  analyzeWinningHand(thirteen, {}, createRuleConfigFromPack(pushDown)).isWinning,
  false,
  "thirteen-orphans switch should affect winning analysis",
);

const storage = createMemoryStorage();
const custom = createCustomRulePack({
  basePackId: defaultPack.id,
  label: "家规 1 Fan",
  description: "测试自定义规则",
  overrides: { minFan: 1, selfDrawAddsFan: true },
});
assert.equal(saveCustomRulePack(custom, { storage }).ok, true, "custom rule pack should save");
assert.equal(loadCustomRulePacks({ storage }).length, 1, "custom rule pack should load");
assert.equal(deleteCustomRulePack(custom.id, { storage }).ok, true, "custom rule pack should delete");
assert.equal(loadCustomRulePacks({ storage }).length, 0, "custom rule pack should be deleted");
assert.equal(clearCustomRulePacks({ storage }).ok, true, "custom rule pack clear should work");

for (let index = 0; index < 55; index += 1) {
  saveCustomRulePack(
    createCustomRulePack({ label: `规则 ${index}`, overrides: { minFan: index % 3 === 0 ? 3 : 0 } }),
    { storage },
  );
}
assert.equal(loadCustomRulePacks({ storage }).length, 50, "custom rule pack storage should keep latest 50");

const brokenStorage = createMemoryStorage({ "tingjing.rulePacks.v1": "{bad" });
assert.deepEqual(loadCustomRulePacks({ storage: brokenStorage }), [], "broken rule pack JSON should not crash");

const ruleJson = serializeRulePacks({ customRulePacks: [custom] });
assert.equal(deserializeRulePacks(ruleJson).customRulePacks.length, 1, "rule pack JSON should import custom packs");
const duplicateRuleJson = serializeRulePacks({ customRulePacks: [custom, custom] });
assert.equal(deserializeRulePacks(duplicateRuleJson).skipped, 1, "duplicate rule pack ids should be skipped");
const badRuleJson = serializeRulePacks({ customRulePacks: [{ ...custom, config: { minFan: 2 } }] });
assert.ok(deserializeRulePacks(badRuleJson).errors.length > 0, "invalid imported rule pack should report errors");

const reviewStorage = createMemoryStorage();
saveCustomRulePack(custom, { storage: reviewStorage });
const exported = exportReviewData({ storage: reviewStorage });
assert.ok(exported.includes("customRulePacks"), "exportReviewData should include custom rule packs");
const parsedExport = deserializeReviewData(exported);
assert.equal(parsedExport.customRulePacks.length, 1, "deserializeReviewData should include custom rule packs");
const importTarget = createMemoryStorage();
const importResult = importReviewData(exported, { storage: importTarget });
assert.equal(importResult.importedRulePacks, 1, "importReviewData should import custom rule packs");
assert.equal(importReviewData(exported, { storage: importTarget }).skipped, 1, "duplicate imported custom pack should skip");

const hand = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 31, 31, 13]);
const strategyDefault = analyzeStrategy(hand, { rules: createRuleConfigFromPack(defaultPack) });
const strategyStrict = analyzeStrategy(hand, { rules: createRuleConfigFromPack(oneFan) });
assert.equal(strategyDefault.ok, true, "default strategy should analyze");
assert.equal(strategyStrict.ok, true, "strict strategy should analyze");
assert.notEqual(
  strategyDefault.routes[STRATEGY_MODES.QUICK_WIN].candidate.ruleState,
  undefined,
  "strategy should keep rule state under rule packs",
);

const snapshot = createReviewSnapshot({
  concealedHand: hand,
  rulePackId: custom.id,
  ruleConfig: createRuleConfigFromPack(custom),
  strategyResult: strategyStrict,
});
assert.equal(snapshot.state.rulePackId, custom.id, "review snapshot should save rulePackId");
assert.equal(snapshot.state.ruleConfig.minFan, 1, "review snapshot should save concrete ruleConfig");
const question = createTrainingQuestionFromSnapshot(snapshot, { mode: STRATEGY_MODES.BALANCED });
assert.equal(question.state.rulePackId, custom.id, "training question should save rulePackId");
assert.equal(question.state.ruleConfig.minFan, 1, "training question should save concrete ruleConfig");

const simulation = simulateDiscardOptions({
  concealedHand: hand,
  ruleConfig: createRuleConfigFromPack(custom),
  candidates: strategyStrict.candidates.slice(0, 1),
  simulationConfig: { trials: 5, maxSelfDraws: 1, seed: 13 },
});
assert.ok(Array.isArray(simulation.results), "simulation should accept rule-pack-derived config");

const legacyJson = serializeReviewData({ reviews: [{ ...snapshot, state: { ...snapshot.state, rulePackId: undefined } }], trainingQuestions: [] });
assert.equal(deserializeReviewData(legacyJson).ok, true, "legacy JSON without rulePackId should import");

console.log("rule pack tests passed");
