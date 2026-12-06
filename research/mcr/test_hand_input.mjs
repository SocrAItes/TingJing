import assert from "node:assert/strict";
import { detectHandRow, validateHandTiles } from "./hand_input.mjs";

function fixture() {
  const width = 620, height = 180;
  const data = new Uint8ClampedArray(width * height * 4);
  function rect(x, y, w, h, rgb) {
    for (let row = y; row < y + h; row++) for (let column = x; column < x + w; column++) data.set([...rgb, 255], (row * width + column) * 4);
  }
  rect(0, 0, width, height, [30, 80, 60]);
  rect(530, 0, 90, height, [245, 240, 230]);
  for (let i = 0; i < 13; i++) rect(50 + i * 18, 10, 14, 22, [235, 225, 210]);
  for (let i = 0; i < 14; i++) {
    rect(20 + i * 34, 95, 30, 45, [240, 230, 210]);
    rect(29 + i * 34, 110, 12, 14, [30, 60, 40]);
  }
  return { data, width, height };
}
const found = detectHandRow(fixture(), 14);
assert.equal(found.slots.length, 14);
assert.ok(found.region.y >= 90 && found.region.y <= 96);
assert.ok(found.slots.every(slot => slot.width >= 30 && slot.height >= 40 && slot.height < 65));
assert.ok(found.slots.at(-1).x < 500);
const thirteen = detectHandRow(fixture(), 13);
assert.equal(thirteen.slots.length, 13);
assert.ok(thirteen.region.y < 40, "do not silently truncate a row of 14 to 13");
assert.equal(detectHandRow({ data: new Uint8ClampedArray(2), width: 100, height: 100 }), null);
const empty = fixture(); empty.data.fill(255);
assert.equal(detectHandRow(empty), null);
assert.equal(validateHandTiles(Array.from({ length: 14 }, (_, i) => i)), "");
assert.match(validateHandTiles(Array(14).fill(0)), /超过四张/);
assert.match(validateHandTiles([true, ...Array(13).fill(1)]), /有效牌面/);
assert.match(validateHandTiles([34, ...Array(13).fill(1)]), /有效牌面/);
console.log("MCR hand input detection and correction validation passed.");
