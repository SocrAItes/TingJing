import assert from "node:assert/strict";
import { countsFromIds } from "../src/mahjong/tiles.mjs";
import {
  STRATEGY_MODES,
  analyzeStrategy,
  mergeRuleConfig,
} from "../src/mahjong/strategy.mjs";
import {
  compareUserDecision,
  createReviewSnapshot,
  generateReviewSummary,
} from "../src/mahjong/review.mjs";
import {
  createTrainingQuestionFromSnapshot,
  gradeTrainingAnswer,
} from "../src/mahjong/training.mjs";
import {
  clearReviewSnapshots,
  clearTrainingQuestions,
  createMemoryStorage,
  deleteReviewSnapshot,
  deleteTrainingQuestion,
  deserializeReviewData,
  exportReviewData,
  importReviewData,
  loadReviewSnapshots,
  loadTrainingQuestions,
  saveReviewSnapshot,
  saveTrainingQuestion,
  serializeReviewData,
} from "../src/mahjong/storage.mjs";

const rules = mergeRuleConfig({ allowChickenHand: true, minFan: 0 });
const hand = countsFromIds([
  0, 1, 2,
  9, 10, 11,
  18, 19, 20,
  27, 27, 31, 31,
  13,
]);
const strategy = analyzeStrategy(hand, {
  rules,
  tableState: {
    myDiscards: ["9m"],
    opponents: [
      { id: "left", discards: ["1s", "2s"], melds: [] },
      { id: "opposite", discards: [], melds: [] },
      { id: "right", discards: ["1m"], melds: [{ owner: "right", type: "pong", tiles: ["7p", "7p", "7p"], open: true }] },
    ],
  },
  simulationConfig: { enabled: true, trials: 30, maxSelfDraws: 2, seed: 1127, discardPolicy: "balanced" },
});
assert.equal(strategy.ok, true, "fixture strategy should be valid");

const snapshot = createReviewSnapshot({
  concealedHand: hand,
  selfMelds: [],
  tableState: strategy.table?.state ?? {},
  ruleConfig: rules,
  simulationConfig: { trials: 30 },
  strategyResult: strategy,
  simulationResult: strategy.simulation,
  selectedMode: STRATEGY_MODES.BALANCED,
  title: "",
  tags: "自定义,防守",
  note: "test note",
});

assert.ok(snapshot.id.startsWith("review-"), "snapshot should generate id");
assert.ok(Date.parse(snapshot.createdAt) > 0, "snapshot should generate ISO createdAt");
assert.equal(snapshot.schemaVersion, 1, "snapshot should include schemaVersion");
assert.deepEqual(snapshot.state.concealedHand, hand, "snapshot should save concealed hand");
assert.deepEqual(snapshot.state.selfMelds, [], "snapshot should save self melds");
assert.ok(snapshot.state.tableState, "snapshot should save table state");
assert.ok(snapshot.state.ruleConfig, "snapshot should save rule config");
assert.ok(snapshot.analysis.strategyResult.candidates.length > 0, "snapshot should save strategy result");
assert.ok(snapshot.analysis.simulationResult, "snapshot should optionally save simulation result");
assert.ok(snapshot.tags.includes("模拟"), "snapshot should infer simulation tag");
assert.ok(snapshot.tags.includes("自定义"), "snapshot should keep provided tags");

const best = strategy.routes[STRATEGY_MODES.BALANCED].candidate;
const comparison = compareUserDecision(snapshot, {
  discard: best.discardId,
  mode: STRATEGY_MODES.BALANCED,
  reason: "follow balanced",
});
assert.equal(comparison.isSameAsRuleRecommendation, true, "matching rule recommendation should be detected");
assert.ok(["excellent", "good"].includes(comparison.grade), "matching recommendation should grade well");
assert.ok(comparison.score >= 75, "matching recommendation should score well");
assert.ok(comparison.differences.length >= 0, "comparison should expose differences array");
assert.ok(comparison.summary.length > 0, "comparison should include summary");

const riskyStrategy = JSON.parse(JSON.stringify(strategy));
const riskyUser = riskyStrategy.candidates.find((candidate) => candidate.discardId !== best.discardId) ?? riskyStrategy.candidates[0];
riskyUser.riskScore = best.riskScore + 50;
riskyUser.actualRemainingCount = Math.max(0, best.actualRemainingCount - 8);
riskyStrategy.routes[STRATEGY_MODES.BALANCED].candidate = best;
const riskySnapshot = createReviewSnapshot({
  concealedHand: hand,
  strategyResult: riskyStrategy,
  selectedMode: STRATEGY_MODES.BALANCED,
});
const riskyComparison = compareUserDecision(riskySnapshot, {
  discard: riskyUser.discardId,
  mode: STRATEGY_MODES.BALANCED,
});
assert.ok(["risky", "mistake"].includes(riskyComparison.grade), "riskier choice should lower grade");
assert.ok(riskyComparison.differences.some((item) => item.type === "risk"), "risk comparison should be reported");
assert.ok(riskyComparison.differences.some((item) => item.type === "effective"), "effective draw loss should be reported");

const unknown = compareUserDecision(snapshot, { discard: "9s", mode: STRATEGY_MODES.BALANCED });
assert.equal(unknown.grade, "unknown", "discard outside candidates should be unknown");
assert.ok(unknown.summary.length > 0, "unknown comparison should still summarize");

const summary = generateReviewSummary(comparison, snapshot);
assert.ok(summary.includes("向听") || summary.includes("进张"), "summary should mention concrete metrics");
assert.ok(summary.includes("危险度") || summary.includes("EV"), "summary should mention risk or EV");
assert.ok(generateReviewSummary({ grade: "unknown" }, snapshot).includes("无法完整判断"), "insufficient data should be explained");

const question = createTrainingQuestionFromSnapshot(snapshot, {
  mode: STRATEGY_MODES.BALANCED,
  includeSimulation: true,
  allowMultipleAcceptedAnswers: true,
});
assert.ok(question.id.startsWith("training-"), "training question should generate id");
assert.ok(question.answer.bestDiscard, "training question should include best discard");
assert.ok(question.answer.acceptedDiscards.length >= 1, "training question should include accepted discards");
assert.ok(["easy", "medium", "hard"].includes(question.difficulty), "training question should include difficulty");

const hardSnapshot = createReviewSnapshot({
  concealedHand: hand,
  strategyResult: {
    ...strategy,
    simulation: { ...strategy.simulation, bestByRiskAdjustedValue: riskyUser.discardId },
  },
  simulationResult: { ...strategy.simulation, bestByRiskAdjustedValue: riskyUser.discardId },
  selectedMode: STRATEGY_MODES.BALANCED,
});
const hardQuestion = createTrainingQuestionFromSnapshot(hardSnapshot, {
  mode: STRATEGY_MODES.BALANCED,
  includeSimulation: true,
  allowMultipleAcceptedAnswers: true,
});
assert.equal(hardQuestion.difficulty, "hard", "rule/simulation conflict should create hard question");

const correct = gradeTrainingAnswer(question, question.answer.bestDiscard);
assert.equal(correct.grade, "correct", "best discard should be correct");
assert.equal(correct.score, 100, "best discard should receive full score");
const accepted = gradeTrainingAnswer(question, question.answer.acceptedDiscards.at(-1));
assert.ok(["correct", "acceptable"].includes(accepted.grade), "accepted discard should receive credit");
const wrong = gradeTrainingAnswer(question, "9s");
assert.equal(wrong.grade, "wrong", "wrong discard should fail");
const outsideHand = gradeTrainingAnswer(question, "P");
assert.equal(outsideHand.grade, "wrong", "discard outside concealed hand should fail");
assert.ok(outsideHand.error, "outside-hand answer should return error");

const storage = createMemoryStorage();
assert.equal(saveReviewSnapshot(snapshot, { storage }).ok, true, "review save should work");
assert.equal(loadReviewSnapshots({ storage }).length, 1, "review load should work");
assert.equal(deleteReviewSnapshot(snapshot.id, { storage }).ok, true, "review delete should work");
assert.equal(loadReviewSnapshots({ storage }).length, 0, "review should be deleted");
assert.equal(clearReviewSnapshots({ storage }).ok, true, "review clear should work");

assert.equal(saveTrainingQuestion(question, { storage }).ok, true, "training save should work");
assert.equal(loadTrainingQuestions({ storage }).length, 1, "training load should work");
assert.equal(deleteTrainingQuestion(question.id, { storage }).ok, true, "training delete should work");
assert.equal(loadTrainingQuestions({ storage }).length, 0, "training should be deleted");
assert.equal(clearTrainingQuestions({ storage }).ok, true, "training clear should work");

for (let index = 0; index < 105; index += 1) {
  saveReviewSnapshot({ ...snapshot, id: `review-limit-${index}`, createdAt: new Date(2026, 0, index + 1).toISOString() }, { storage });
}
assert.equal(loadReviewSnapshots({ storage }).length, 100, "review storage should keep latest 100 items");
for (let index = 0; index < 205; index += 1) {
  saveTrainingQuestion({ ...question, id: `training-limit-${index}`, createdAt: new Date(2026, 0, index + 1).toISOString() }, { storage });
}
assert.equal(loadTrainingQuestions({ storage }).length, 200, "training storage should keep latest 200 items");

const brokenStorage = createMemoryStorage({ "tingjing.reviews.v1": "{bad json" });
assert.deepEqual(loadReviewSnapshots({ storage: brokenStorage }), [], "broken localStorage JSON should not crash");
const unavailableStorage = {
  getItem() {
    throw new Error("blocked");
  },
  setItem() {
    throw new Error("blocked");
  },
  removeItem() {
    throw new Error("blocked");
  },
};
assert.equal(saveReviewSnapshot(snapshot, { storage: unavailableStorage }).ok, false, "unavailable storage should return error");

const json = serializeReviewData({ reviews: [snapshot], trainingQuestions: [question] });
const parsed = deserializeReviewData(json);
assert.equal(parsed.ok, true, "export JSON should deserialize");
assert.equal(parsed.reviews.length, 1, "deserialize should include reviews");
assert.equal(parsed.trainingQuestions.length, 1, "deserialize should include training questions");
assert.equal(deserializeReviewData("{bad").ok, false, "bad JSON should fail safely");
assert.equal(deserializeReviewData.toString().includes("eval"), false, "deserialize should not use eval");

const importStorage = createMemoryStorage();
const firstImport = importReviewData(json, { storage: importStorage });
assert.equal(firstImport.importedReviews, 1, "import should add reviews");
assert.equal(firstImport.importedTrainingQuestions, 1, "import should add training questions");
const duplicateImport = importReviewData(json, { storage: importStorage });
assert.equal(duplicateImport.skipped, 2, "duplicate import should skip ids");
const withInvalid = serializeReviewData({ reviews: [{ bad: true }, snapshot], trainingQuestions: [{ bad: true }, question] });
const invalidImport = importReviewData(withInvalid, { storage: createMemoryStorage() });
assert.ok(invalidImport.errors.length > 0, "invalid import items should report errors");
const exported = exportReviewData({ storage: importStorage });
assert.ok(exported.includes("\"app\": \"TingJing\""), "exportReviewData should return valid export JSON");

console.log("review training tests passed");
