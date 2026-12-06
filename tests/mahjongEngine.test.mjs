import assert from "node:assert/strict";
import {
  TILE_TYPES,
  addTile,
  countsFromIds,
  createEmptyCounts,
  expandCounts,
  removeTile,
  sortTileIds,
} from "../src/mahjong/tiles.mjs";
import {
  analyzeHand,
  calculateEffectiveDraws,
  calculateShanten,
  formatShanten,
  isStandardWinningHand,
  recommendDiscards,
  validateHand,
} from "../src/mahjong/engine.mjs";

assert.equal(TILE_TYPES.length, 34, "无花麻将应包含 34 种牌");

const unsorted = [31, 0, 18, 1, 9];
assert.deepEqual(sortTileIds(unsorted), [0, 1, 9, 18, 31], "应按 34 种牌顺序排序");

const illegalFiveCopies = createEmptyCounts();
illegalFiveCopies[0] = 5;
assert.equal(validateHand(illegalFiveCopies).ok, false, "同一种牌超过 4 张应非法");

const wrongSize = countsFromIds([0, 1, 2]);
assert.equal(validateHand(wrongSize).ok, false, "非 13/14 张手牌应非法");
assert.equal(validateHand([1, 1, 1]).ok, false, "非 34 长度统计数组应返回校验错误而不是抛异常");

const winningHand = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 27, 8, 8]);
assert.equal(isStandardWinningHand(winningHand), true, "应识别 4 面子 + 1 雀头标准胡");
assert.equal(calculateShanten(winningHand), -1, "标准胡牌向听数应为 -1");

const readyHand = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 27, 8]);
assert.equal(calculateShanten(readyHand), 0, "单吊 9万的 13 张手牌应为听牌");
const waits = calculateEffectiveDraws(readyHand);
assert.ok(waits.draws.some((draw) => draw.id === 8), "有效进张应包含 9万");
assert.equal(formatShanten(0), "听牌", "向听文案应格式化听牌状态");

const oneAway = countsFromIds([0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 7, 8, 13]);
assert.equal(calculateShanten(oneAway), 1, "三面子散牌应为一向听");
assert.ok(calculateEffectiveDraws(oneAway).remainingCount > 0, "一向听手牌应计算有效进张");

const drawn = addTile(readyHand, 13);
const advice = recommendDiscards(drawn);
assert.equal(advice.ok, true, "14 张手牌应生成弃牌建议");
assert.ok(advice.recommended, "应存在最佳弃牌");
assert.ok(advice.candidates.length > 0, "应枚举候选弃牌");
assert.ok(advice.recommended.explanation.includes("打出后"), "推荐应包含解释文案");

const analysis = analyzeHand(drawn);
assert.equal(analysis.validation.ok, true, "主链路应通过校验");
assert.equal(typeof analysis.shanten, "number", "主链路应返回向听数");
assert.ok(analysis.effectiveDraws, "主链路应返回有效进张");
assert.ok(analysis.discardAdvice.recommended, "主链路应返回推荐弃牌");

const removed = removeTile(drawn, 13);
assert.deepEqual(expandCounts(removed), expandCounts(readyHand), "增删牌工具应保持统计一致");

console.log("mahjong engine tests passed");
