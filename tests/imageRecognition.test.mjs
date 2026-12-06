import assert from "node:assert/strict";
import {
  applyRecognitionResultsToSlots,
  classifyFingerprint,
  classifySlots,
  compareFingerprints,
  createTileFingerprint,
  rankTemplateMatches,
} from "../src/mahjong/imageRecognition.mjs";
import { createVisionTemplate } from "../src/mahjong/visionTemplates.mjs";
import { applyImageInputToGameState, createImageInputState } from "../src/mahjong/imageInput.mjs";
import { countsFromIds, tileIdFromShort } from "../src/mahjong/tiles.mjs";
import { analyzeStrategy } from "../src/mahjong/strategy.mjs";
import { createReviewSnapshot } from "../src/mahjong/review.mjs";
import { createTrainingQuestionFromSnapshot } from "../src/mahjong/training.mjs";

const pixelsA = Array.from({ length: 64 }, (_, index) => (index % 16) / 15);
const pixelsB = Array.from({ length: 64 }, (_, index) => 1 - ((index % 16) / 15));
const pixelsSlight = Array.from({ length: 64 }, (_, index) => (Math.sin(index) + 1) / 2);

const fpA = createTileFingerprint({ pixels: pixelsA, width: 8, height: 8, targetWidth: 4, targetHeight: 4 });
const fpA2 = createTileFingerprint({ pixels: pixelsA, width: 8, height: 8, targetWidth: 4, targetHeight: 4 });
const fpB = createTileFingerprint({ pixels: pixelsB, width: 8, height: 8, targetWidth: 4, targetHeight: 4 });
const fpSlight = createTileFingerprint({ pixels: pixelsSlight, width: 8, height: 8, targetWidth: 4, targetHeight: 4 });

assert.deepEqual(fpA, fpA2, "fingerprint should be stable");
assert.equal(fpA.length, 16);
assert.ok(compareFingerprints(fpA, fpA2) > 0.99, "same fingerprint should have high similarity");
assert.ok(compareFingerprints(fpA, fpB) < 0.2, "opposite fingerprint should have low similarity");

const template1m = createVisionTemplate({ id: "tpl-1m", tile: "1m", fingerprint: fpA });
const template2m = createVisionTemplate({ id: "tpl-2m", tile: "2m", fingerprint: fpB });
const ranked = rankTemplateMatches({ fingerprint: fpA, templates: [template2m, template1m] });
assert.equal(ranked[0].tile, "1m");
assert.ok(ranked[0].confidence >= ranked[1].confidence);

const high = classifyFingerprint({ fingerprint: fpA, templates: [template1m] });
assert.equal(high.confidenceLevel, "high");
assert.equal(high.needsReview, false);

const medium = classifyFingerprint({
  fingerprint: fpSlight,
  templates: [template1m],
  thresholds: { highConfidence: 0.82, mediumConfidence: 0.4 },
});
assert.equal(medium.confidenceLevel, "medium");
assert.equal(medium.needsReview, true);

const low = classifyFingerprint({
  fingerprint: fpB,
  templates: [template1m],
  thresholds: { highConfidence: 0.82, mediumConfidence: 0.68 },
});
assert.ok(["low", "none"].includes(low.confidenceLevel));
assert.equal(low.needsReview, true);

const noTemplate = classifyFingerprint({ fingerprint: fpA, templates: [] });
assert.equal(noTemplate.confidenceLevel, "none");
assert.ok(noTemplate.warnings.length > 0);

const slots = [
  { id: "slot-1", target: "concealedHand", tile: "" },
  { id: "slot-2", target: "concealedHand", tile: "" },
];
const batch = classifySlots({
  slots,
  fingerprintsBySlotId: { "slot-1": fpA, "slot-2": fpB },
  templates: [template1m, template2m],
});
assert.equal(batch.results.length, 2);
assert.equal(batch.results[0].bestTile, "1m");
assert.equal(batch.results[1].bestTile, "2m");

const appliedHigh = applyRecognitionResultsToSlots({
  slots,
  recognitionResults: batch.results,
});
assert.equal(appliedHigh.errors.length, 0);
assert.equal(appliedHigh.appliedCount, 2);
assert.equal(appliedHigh.slots[0].tile, "1m");

const lowApply = applyRecognitionResultsToSlots({
  slots,
  recognitionResults: [{ slotId: "slot-1", bestTile: "1m", confidenceLevel: "low", confidence: 0.4, candidates: [] }],
});
assert.equal(lowApply.appliedCount, 0, "low confidence should not auto apply");
assert.equal(lowApply.slots[0].tile, "");

const overflowApply = applyRecognitionResultsToSlots({
  slots: Array.from({ length: 5 }, (_, index) => ({ id: `dup-${index}`, target: "concealedHand", tile: "" })),
  recognitionResults: Array.from({ length: 5 }, (_, index) => ({
    slotId: `dup-${index}`,
    bestTile: "1m",
    confidenceLevel: "high",
    confidence: 0.99,
    candidates: [],
  })),
});
assert.ok(overflowApply.errors.length > 0, "recognition result exceeding four copies should error");

const handTiles = ["1m", "2m", "3m", "1p", "2p", "3p", "1s", "2s", "3s", "4m", "5m", "5p", "6p", "E"];
const handSlots = handTiles.map((tile, index) => ({
  id: `hand-${index}`,
  target: "concealedHand",
  tile,
  x: 0,
  y: 0,
  width: 10,
  height: 10,
}));
const applied = applyImageInputToGameState({
  imageInput: createImageInputState({ slots: handSlots }),
  currentState: { concealedHand: countsFromIds([tileIdFromShort("9m")]), tableState: {} },
  mode: "replace",
});
assert.equal(applied.errors.length, 0);
const strategy = analyzeStrategy(applied.nextState.concealedHand, { tableState: applied.nextState.tableState });
assert.equal(strategy.ok, true, "recognition-applied state should be analyzable");

const snapshot = createReviewSnapshot({
  concealedHand: applied.nextState.concealedHand,
  tableState: applied.nextState.tableState,
  strategyResult: strategy,
});
const question = createTrainingQuestionFromSnapshot(snapshot);
assert.equal(JSON.stringify(snapshot).includes("base64"), false);
assert.equal(JSON.stringify(question).includes("base64"), false);

console.log("image recognition tests passed");
