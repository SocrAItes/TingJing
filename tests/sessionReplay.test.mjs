import assert from "node:assert/strict";
import {
  appendSessionEvent,
  clearSessions,
  createSession,
  createSessionEvent,
  deleteSession,
  deserializeSessions,
  exportSessions,
  importSessions,
  loadSessions,
  saveSession,
  serializeSessions,
  undoSessionEvent,
  redoSessionEvent,
  validateSessionEvent,
} from "../src/mahjong/sessionLog.mjs";
import {
  applySessionEvent,
  createReviewSnapshotFromSessionStep,
  createTrainingQuestionFromSessionStep,
  getCurrentSessionState,
  rebuildStateAtEvent,
} from "../src/mahjong/sessionReplay.mjs";
import { analyzeSessionStats } from "../src/mahjong/sessionStats.mjs";
import { createEmptyTableState } from "../src/mahjong/table.mjs";
import { STRATEGY_MODES } from "../src/mahjong/strategy.mjs";
import { createMemoryStorage } from "../src/mahjong/storage.mjs";
import { countsFromIds, tileIdFromShort } from "../src/mahjong/tiles.mjs";

function ids(shorts) {
  return shorts.map(tileIdFromShort);
}

function hand(shorts) {
  return countsFromIds(ids(shorts));
}

function baseState(shorts = ["1m", "2m", "3m", "4p"]) {
  return {
    concealedHand: hand(shorts),
    selfMelds: [],
    tableState: createEmptyTableState(),
    rulePackId: "hong-kong-guangdong-no-flower-beta",
    ruleConfig: { flowers: false, allowChickenHand: true, minFan: 0 },
  };
}

const session = createSession({
  initialState: baseState(),
  title: "session test",
  tags: ["训练"],
});
assert.ok(session.id);
assert.ok(session.createdAt);
assert.equal(session.schemaVersion, 1);
assert.equal(session.initialState.rulePackId, "hong-kong-guangdong-no-flower-beta");
assert.equal(session.initialState.ruleConfig.minFan, 0);
assert.equal(JSON.stringify(session).includes("base64"), false);

const validDiscard = createSessionEvent({ type: "discard", actor: "self", tile: "1m" });
assert.equal(validateSessionEvent(validDiscard).isValid, true);
assert.equal(validateSessionEvent({ type: "discard", actor: "self", tile: "not-a-tile" }).isValid, false);
assert.equal(validateSessionEvent({ type: "discard", actor: "ghost", tile: "1m" }).isValid, false);
assert.equal(validateSessionEvent({ type: "teleport", actor: "self", tile: "1m" }).isValid, false);
assert.equal(
  validateSessionEvent({
    type: "meld",
    actor: "self",
    meld: { owner: "self", type: "chow", tiles: ["E", "S", "W"], open: true },
  }).isValid,
  false,
);
assert.equal(
  validateSessionEvent({
    type: "image-input",
    actor: "self",
    appliedState: baseState(),
    note: "data:image/png;base64,abc",
  }).isValid,
  false,
);

const afterSelfDiscard = applySessionEvent(session.initialState, validDiscard);
assert.equal(afterSelfDiscard.ok, true);
assert.equal(afterSelfDiscard.state.concealedHand[tileIdFromShort("1m")], 0);
assert.deepEqual(afterSelfDiscard.state.tableState.myDiscards, ids(["1m"]));

const afterOpponentDiscard = applySessionEvent(session.initialState, {
  type: "discard",
  actor: "left",
  tile: "2m",
});
assert.equal(afterOpponentDiscard.ok, true);
assert.deepEqual(afterOpponentDiscard.state.tableState.opponents.find((item) => item.id === "left").discards, ids(["2m"]));

const afterDraw = applySessionEvent(session.initialState, {
  type: "draw",
  actor: "self",
  tile: "5p",
});
assert.equal(afterDraw.ok, true);
assert.equal(afterDraw.state.concealedHand[tileIdFromShort("5p")], 1);

const afterRuleChange = applySessionEvent(session.initialState, {
  type: "rule-change",
  actor: "self",
  rulePackId: "guangdong-chicken-pinghu-one-fan-beta",
  ruleConfig: { flowers: false, allowChickenHand: true, minFan: 1 },
});
assert.equal(afterRuleChange.ok, true);
assert.equal(afterRuleChange.state.rulePackId, "guangdong-chicken-pinghu-one-fan-beta");
assert.equal(afterRuleChange.state.ruleConfig.minFan, 1);

const manualState = baseState(["7s", "8s"]);
const afterManualEdit = applySessionEvent(session.initialState, {
  type: "manual-edit",
  actor: "self",
  appliedState: manualState,
});
assert.equal(afterManualEdit.ok, true);
assert.equal(afterManualEdit.state.concealedHand[tileIdFromShort("7s")], 1);

const invalidVisible = applySessionEvent(baseState(["1m", "1m", "1m", "1m"]), {
  type: "discard",
  actor: "left",
  tile: "1m",
});
assert.equal(invalidVisible.ok, false);
assert.ok(invalidVisible.errors.length > 0);

let appended = appendSessionEvent(session, validDiscard);
assert.equal(appended.ok, true);
assert.equal(appended.session.summary.eventCount, 1);
const undone = undoSessionEvent(appended.session);
assert.equal(undone.ok, true);
assert.equal(undone.session.events.length, 0);
assert.equal(undone.session.undoneEvents.length, 1);
const redone = redoSessionEvent(undone.session);
assert.equal(redone.ok, true);
assert.equal(redone.session.events.length, 1);
const appendedAfterUndo = appendSessionEvent(undone.session, createSessionEvent({ type: "discard", actor: "left", tile: "3m" }));
assert.equal(appendedAfterUndo.session.undoneEvents.length, 0);
assert.deepEqual(session.events, []);

const twoEventSession = appendSessionEvent(
  appended.session,
  createSessionEvent({ type: "discard", actor: "left", tile: "3m" }),
).session;
assert.equal(rebuildStateAtEvent(twoEventSession, 0).ok, true);
assert.equal(rebuildStateAtEvent(twoEventSession, 0).state.tableState.myDiscards.length, 0);
const rebuiltLatest = rebuildStateAtEvent(twoEventSession, twoEventSession.events.length);
assert.equal(rebuiltLatest.ok, true);
assert.equal(rebuiltLatest.state.tableState.myDiscards.length, 1);
assert.equal(getCurrentSessionState(twoEventSession).state.tableState.opponents.find((item) => item.id === "left").discards.length, 1);

const badSession = appendSessionEvent(
  createSession({ initialState: baseState(["1m"]) }),
  createSessionEvent({ type: "discard", actor: "self", tile: "2m" }),
).session;
const failedReplay = rebuildStateAtEvent(badSession, badSession.events.length);
assert.equal(failedReplay.ok, false);
assert.equal(failedReplay.failedIndex, 0);

const analysisEvent = createSessionEvent({
  type: "analysis",
  actor: "self",
  analysisSnapshot: {
    selectedMode: STRATEGY_MODES.BALANCED,
    recommendedDiscard: "1m",
    riskScore: 32,
    riskAdjustedValue: 0.23,
    shantenAfter: 1,
  },
});
const decisionEvent = createSessionEvent({
  type: "discard",
  actor: "self",
  tile: "1m",
  userDecision: { discard: "1m", mode: STRATEGY_MODES.BALANCED },
  analysisSnapshot: { recommendedDiscard: "1m", riskScore: 32, riskAdjustedValue: 0.23 },
});
const statsSession = appendSessionEvent(
  appendSessionEvent(session, analysisEvent).session,
  decisionEvent,
).session;
const stats = analyzeSessionStats(statsSession);
assert.equal(stats.eventCount, 2);
assert.equal(stats.decisionCount, 1);
assert.equal(stats.discardCount, 1);
assert.equal(stats.recommendationMatchRate, 1);
assert.equal(stats.modeUsage.balanced, 2);
assert.ok(stats.riskTrend.length >= 1);
assert.ok(analyzeSessionStats(session).warnings.length > 0);

const fakeCandidate = {
  discardId: tileIdFromShort("1m"),
  discardLabel: "1m",
  shantenAfter: 1,
  actualRemainingCount: 8,
  legalWaitRemaining: 2,
  riskScore: 20,
  routeScores: { [STRATEGY_MODES.BALANCED]: 90 },
};
const strategyResult = {
  ok: true,
  candidates: [fakeCandidate],
  routes: { [STRATEGY_MODES.BALANCED]: { candidate: fakeCandidate } },
  current: { shanten: 1 },
};
const reviewFromStep = createReviewSnapshotFromSessionStep(twoEventSession, 1, {
  strategyResult,
  selectedMode: STRATEGY_MODES.BALANCED,
});
assert.equal(reviewFromStep.ok, true);
assert.equal(reviewFromStep.snapshot.state.tableState.myDiscards.length, 1);
const trainingFromStep = createTrainingQuestionFromSessionStep(twoEventSession, 1, {
  strategyResult,
  selectedMode: STRATEGY_MODES.BALANCED,
});
assert.equal(trainingFromStep.ok, true);
assert.equal(trainingFromStep.question.answer.bestDiscard, "1m");

const storage = createMemoryStorage();
assert.equal(saveSession(twoEventSession, { storage }).ok, true);
assert.equal(loadSessions({ storage }).length, 1);
assert.equal(deleteSession(twoEventSession.id, { storage }).ok, true);
assert.equal(loadSessions({ storage }).length, 0);
assert.equal(saveSession(twoEventSession, { storage }).ok, true);
assert.ok(exportSessions({ storage }).includes("sessions"));
assert.equal(clearSessions({ storage }).ok, true);
assert.equal(loadSessions({ storage }).length, 0);
storage.setItem("tingjing.sessions.v1", "{bad json");
assert.equal(loadSessions({ storage }).length, 0);

const limitStorage = createMemoryStorage();
for (let index = 0; index < 55; index += 1) {
  saveSession(createSession({ initialState: baseState(), title: `s-${index}` }), { storage: limitStorage });
}
assert.equal(loadSessions({ storage: limitStorage }).length, 50);

const exported = serializeSessions({ sessions: [twoEventSession] });
const parsed = deserializeSessions(exported);
assert.equal(parsed.ok, true);
assert.equal(parsed.sessions.length, 1);
const importStorage = createMemoryStorage();
assert.equal(importSessions(exported, { storage: importStorage }).imported, 1);
assert.equal(importSessions(exported, { storage: importStorage }).skipped, 1);
const invalidImport = importSessions(
  JSON.stringify({ app: "TingJing", schemaVersion: 1, sessions: [{ id: "", schemaVersion: 1 }] }),
  { storage: importStorage },
);
assert.ok(invalidImport.errors.length > 0);
assert.equal(JSON.stringify(loadSessions({ storage: importStorage })).includes("base64"), false);
assert.equal(JSON.stringify(loadSessions({ storage: importStorage })).includes("blob:"), false);

console.log("sessionReplay tests passed");
