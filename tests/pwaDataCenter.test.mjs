import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PWA_CACHE_VERSION,
  PWA_CORE_ASSETS,
  getOnlineStatus,
  getPwaSupportStatus,
  sendServiceWorkerMessage,
} from "../src/mahjong/pwa.mjs";
import {
  DATA_DOMAINS,
  clearAllLocalUserData,
  clearLocalDataDomain,
  collectLocalDataSummary,
  createMemoryStorage,
  exportAllLocalData,
  importAllLocalData,
  validateBackupPayload,
} from "../src/mahjong/dataCenter.mjs";
import {
  REVIEW_STORAGE_KEY,
  RULE_PACK_STORAGE_KEY,
  TRAINING_STORAGE_KEY,
  UI_PREFERENCES_STORAGE_KEY,
} from "../src/mahjong/storage.mjs";
import { createCustomRulePack } from "../src/mahjong/rulePacks.mjs";
import { createVisionTemplate, VISION_TEMPLATE_STORAGE_KEY } from "../src/mahjong/visionTemplates.mjs";
import { createSession, SESSION_STORAGE_KEY } from "../src/mahjong/sessionLog.mjs";

const manifest = JSON.parse(readFileSync("manifest.webmanifest", "utf8"));
const swSource = readFileSync("sw.js", "utf8");

assert.equal(getPwaSupportStatus({ navigatorLike: {}, locationLike: { protocol: "https:", hostname: "example.com" } }).supported, false);
assert.equal(
  getPwaSupportStatus({ navigatorLike: { serviceWorker: {} }, locationLike: { protocol: "file:", hostname: "" } }).supported,
  false,
  "file:// should be unsupported",
);
assert.equal(
  getPwaSupportStatus({ navigatorLike: { serviceWorker: {} }, locationLike: { protocol: "http:", hostname: "localhost" } }).canRegister,
  true,
  "localhost should be registerable",
);
assert.deepEqual(getOnlineStatus({ onLine: false }), { online: false, known: true });
const timeout = await sendServiceWorkerMessage({
  navigatorLike: { serviceWorker: { controller: { postMessage() {} } } },
  message: { type: "PING" },
  timeoutMs: 5,
});
assert.equal(timeout.ok, false, "Service Worker message timeout should return a safe error");

assert.equal(manifest.name, "听境 TingJing Mahjong Coach");
assert.equal(manifest.short_name, "TingJing");
assert.equal(manifest.start_url, "./index.html");
assert.equal(manifest.display, "standalone");
assert.ok(PWA_CACHE_VERSION, "cache version should exist");
assert.ok(PWA_CORE_ASSETS.includes("./index.html"), "cache list should include app shell");
assert.equal(PWA_CORE_ASSETS.some((asset) => asset.includes(".agents")), false, "cache list must not include .agents");
assert.equal(PWA_CORE_ASSETS.some((asset) => asset.includes(".claude")), false, "cache list must not include .claude");
assert.equal(PWA_CORE_ASSETS.some((asset) => asset.includes("artifacts")), false, "cache list must not include artifacts");
assert.equal(PWA_CORE_ASSETS.some((asset) => asset.startsWith("blob:")), false, "cache list must not include blob URLs");
assert.equal(swSource.includes("CACHE_VERSION"), true, "service worker should include cache version");
assert.equal(swSource.includes(".agents"), true, "service worker should explicitly avoid .agents requests");

const review = {
  id: "review-1",
  schemaVersion: 1,
  createdAt: "2026-05-17T00:00:00.000Z",
  state: {},
  analysis: {},
};
const trainingQuestion = {
  id: "training-1",
  schemaVersion: 1,
  createdAt: "2026-05-17T00:00:00.000Z",
  state: {},
  answer: { bestDiscard: "1m" },
};
const rulePack = createCustomRulePack({ label: "Local Pack", overrides: { minFan: 1 } });
const template = createVisionTemplate({
  id: "tpl-1",
  tile: "1m",
  fingerprint: [0.1, 0.2, 0.3],
});
const session = createSession({ initialState: { concealedHand: [] }, title: "Local Session" });

const emptyStorage = createMemoryStorage();
const emptySummary = collectLocalDataSummary(emptyStorage);
assert.equal(emptySummary.domains.reviews.count, 0);
assert.equal(emptySummary.domains.trainingQuestions.count, 0);
assert.equal(emptySummary.domains.customRulePacks.count, 0);
assert.equal(emptySummary.domains.visionTemplates.count, 0);
assert.equal(emptySummary.domains.sessions.count, 0);
assert.ok(emptySummary.totalBytesApprox >= 0);

const storage = createMemoryStorage({
  [REVIEW_STORAGE_KEY]: JSON.stringify([review]),
  [TRAINING_STORAGE_KEY]: JSON.stringify([trainingQuestion]),
  [RULE_PACK_STORAGE_KEY]: JSON.stringify([rulePack]),
  [VISION_TEMPLATE_STORAGE_KEY]: JSON.stringify([template]),
  [SESSION_STORAGE_KEY]: JSON.stringify([session]),
  [UI_PREFERENCES_STORAGE_KEY]: JSON.stringify({ uiMode: "expert", lastSelectedRulePackId: rulePack.id }),
});

const summary = collectLocalDataSummary(storage);
assert.equal(summary.domains.reviews.count, 1);
assert.equal(summary.domains.trainingQuestions.count, 1);
assert.equal(summary.domains.customRulePacks.count, 1);
assert.equal(summary.domains.visionTemplates.count, 1);
assert.equal(summary.domains.sessions.count, 1);

const brokenSummary = collectLocalDataSummary(createMemoryStorage({ [REVIEW_STORAGE_KEY]: "{bad" }));
assert.equal(brokenSummary.domains.reviews.corrupted, true, "corrupted JSON should be isolated to one domain");

const exported = exportAllLocalData(storage);
const parsed = JSON.parse(exported);
assert.equal(parsed.app, "TingJing");
assert.equal(parsed.schemaVersion, 1);
assert.equal(parsed.data.reviews.length, 1);
assert.equal(parsed.data.trainingQuestions.length, 1);
assert.equal(parsed.data.customRulePacks.length, 1);
assert.equal(parsed.data.visionTemplates.length, 1);
assert.equal(parsed.data.sessions.length, 1);
assert.equal(exported.includes("base64"), false);
assert.equal(exported.includes("blob:"), false);
assert.equal(exported.includes("objectUrl"), false);

assert.equal(validateBackupPayload(parsed).isValid, true);
assert.equal(validateBackupPayload({ ...parsed, data: { reviews: [{ objectUrl: "blob:bad" }] } }).isValid, false);

const importTarget = createMemoryStorage();
const importResult = importAllLocalData(exported, importTarget);
assert.equal(importResult.ok, true);
assert.equal(importResult.imported.reviews, 1);
assert.equal(importResult.imported.trainingQuestions, 1);
assert.equal(importResult.imported.customRulePacks, 1);
assert.equal(importResult.imported.visionTemplates, 1);
assert.equal(importResult.imported.sessions, 1);
assert.equal(collectLocalDataSummary(importTarget).domains.sessions.count, 1);

const duplicateImport = importAllLocalData(exported, importTarget);
assert.ok(duplicateImport.skipped >= 5, "duplicate ids should be skipped");
const invalidImport = importAllLocalData("{bad", importTarget);
assert.equal(invalidImport.ok, false, "invalid backup JSON should not crash");
const invalidRecordPayload = {
  ...parsed,
  data: { ...parsed.data, reviews: [{ bad: true }] },
};
const invalidRecordImport = importAllLocalData(invalidRecordPayload, createMemoryStorage());
assert.ok(invalidRecordImport.errors.length > 0, "invalid records should report errors");
assert.equal(importAllLocalData.toString().includes("eval"), false, "import must not use eval");

assert.equal(clearLocalDataDomain(DATA_DOMAINS.REVIEWS, importTarget).ok, true);
const afterReviewClear = collectLocalDataSummary(importTarget);
assert.equal(afterReviewClear.domains.reviews.count, 0);
assert.equal(afterReviewClear.domains.trainingQuestions.count, 1);
const clearAll = clearAllLocalUserData(importTarget);
assert.equal(clearAll.ok, true);
const afterClearAll = collectLocalDataSummary(importTarget);
assert.equal(afterClearAll.domains.sessions.count, 0);
assert.equal(afterClearAll.domains.visionTemplates.count, 0);

console.log("pwa data center tests passed");
