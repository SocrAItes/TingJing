import assert from "node:assert/strict";
import {
  createImageInputState,
  generateLinearTileSlots,
  applyImageInputToGameState,
  validateImageFileMeta,
} from "../src/mahjong/imageInput.mjs";
import {
  clearSlotTile,
  removeSlot,
  setSlotTile,
  validateAnnotatedSlots,
} from "../src/mahjong/tileCorrection.mjs";
import { countsFromIds, countTiles, tileIdFromShort } from "../src/mahjong/tiles.mjs";
import { analyzeStrategy } from "../src/mahjong/strategy.mjs";

assert.equal(validateImageFileMeta({ mimeType: "image/png", sizeBytes: 1000, width: 800, height: 300 }).isValid, true);
assert.equal(validateImageFileMeta({ mimeType: "image/jpeg", sizeBytes: 1000, width: 800, height: 300 }).isValid, true);
assert.equal(validateImageFileMeta({ mimeType: "image/webp", sizeBytes: 1000, width: 800, height: 300 }).isValid, true);
assert.equal(validateImageFileMeta({ mimeType: "text/plain", sizeBytes: 1000, width: 800, height: 300 }).isValid, false);
assert.equal(validateImageFileMeta({ mimeType: "image/png", sizeBytes: 9 * 1024 * 1024, width: 800, height: 300 }).isValid, false);
assert.ok(validateImageFileMeta({ mimeType: "image/png", sizeBytes: 1000, width: 120, height: 80 }).warnings.length > 0);

const generated = generateLinearTileSlots({
  imageWidth: 900,
  imageHeight: 260,
  count: 14,
  startX: 30,
  startY: 120,
  tileWidth: 40,
  tileHeight: 64,
  gap: 6,
});
assert.equal(generated.errors.length, 0);
assert.equal(generated.slots.length, 14);
assert.equal(new Set(generated.slots.map((slot) => slot.id)).size, 14);
assert.equal(generated.slots[0].target, "concealedHand");
assert.ok(generateLinearTileSlots({ imageWidth: 900, imageHeight: 260, count: 0 }).errors.length > 0);
assert.ok(
  generateLinearTileSlots({
    imageWidth: 120,
    imageHeight: 80,
    count: 4,
    startX: 100,
    startY: 60,
    tileWidth: 50,
    tileHeight: 50,
  }).warnings.length > 0,
);

let slots = generated.slots.slice(0, 2);
let setResult = setSlotTile(slots, slots[0].id, "1m");
assert.equal(setResult.errors.length, 0);
assert.equal(setResult.slots[0].tile, "1m");
assert.ok(setSlotTile(slots, slots[0].id, "bad").errors.length > 0);

let clearResult = clearSlotTile(setResult.slots, slots[0].id);
assert.equal(clearResult.errors.length, 0);
assert.equal(clearResult.slots[0].tile, "");

let removeResult = removeSlot(clearResult.slots, slots[1].id);
assert.equal(removeResult.errors.length, 0);
assert.equal(removeResult.slots.length, 1);

const warningValidation = validateAnnotatedSlots([{ id: "slot-a", target: "concealedHand", tile: "" }]);
assert.equal(warningValidation.isValid, true);
assert.ok(warningValidation.warnings.length > 0);

const duplicateValidation = validateAnnotatedSlots(
  Array.from({ length: 5 }, (_, index) => ({
    id: `dup-${index}`,
    target: "concealedHand",
    tile: "1m",
  })),
);
assert.equal(duplicateValidation.isValid, false);
assert.ok(duplicateValidation.errors.some((error) => error.includes("超过 4")));

const handTiles = ["1m", "2m", "3m", "1p", "2p", "3p", "1s", "2s", "3s", "4m", "5m", "5p", "6p", "E"];
const filledHandSlots = generated.slots.map((slot, index) => ({
  ...slot,
  tile: handTiles[index],
}));
const imageInput = createImageInputState({
  fileName: "hand.png",
  imageMeta: { mimeType: "image/png", sizeBytes: 1234, width: 900, height: 260 },
  slots: filledHandSlots,
});

const replaced = applyImageInputToGameState({
  imageInput,
  currentState: { concealedHand: countsFromIds([tileIdFromShort("9m")]), tableState: {} },
  mode: "replace",
});
assert.equal(replaced.errors.length, 0);
assert.equal(countTiles(replaced.nextState.concealedHand), 14);
assert.equal(replaced.appliedCounts.concealedHand, 14);

const mergeInput = createImageInputState({
  imageMeta: { mimeType: "image/png", sizeBytes: 1234, width: 900, height: 260 },
  slots: generated.slots.slice(0, 2).map((slot, index) => ({ ...slot, tile: index === 0 ? "2m" : "3m" })),
});
const merged = applyImageInputToGameState({
  imageInput: mergeInput,
  currentState: { concealedHand: countsFromIds([tileIdFromShort("1m")]), tableState: {} },
  mode: "merge",
});
assert.equal(merged.errors.length, 0);
assert.equal(countTiles(merged.nextState.concealedHand), 3);

const overflow = applyImageInputToGameState({
  imageInput: createImageInputState({
    slots: Array.from({ length: 5 }, (_, index) => ({ id: `bad-${index}`, target: "concealedHand", tile: "1m" })),
  }),
  currentState: { concealedHand: [], tableState: {} },
  mode: "replace",
});
assert.ok(overflow.errors.length > 0);

const analysis = analyzeStrategy(replaced.nextState.concealedHand, {
  tableState: replaced.nextState.tableState,
});
assert.equal(analysis.ok, true, "applied image hand should be analyzable");
assert.equal(JSON.stringify(replaced).includes("base64"), false, "image binary/base64 should not be included");

const discardInput = createImageInputState({
  slots: [
    { id: "discard-1", target: "myDiscards", tile: "9m", x: 0, y: 0, width: 10, height: 10 },
    { id: "discard-2", target: "leftDiscards", tile: "E", x: 0, y: 0, width: 10, height: 10 },
  ],
});
const discardApply = applyImageInputToGameState({
  imageInput: discardInput,
  currentState: { concealedHand: replaced.nextState.concealedHand, tableState: {} },
  mode: "replace",
});
assert.equal(discardApply.errors.length, 0);
assert.equal(discardApply.nextState.tableState.myDiscards.length, 1);
assert.equal(discardApply.nextState.tableState.opponents.find((opponent) => opponent.id === "left").discards.length, 1);

console.log("image input tests passed");
