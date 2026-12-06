import { addTile, tileLabel } from "./tiles.mjs";
import { analyzeWinningHand } from "./scoring.mjs";
import { buildVisibleTileCounts } from "./table.mjs";
import { getSelfMelds } from "./melds.mjs";
import { calculateStandardShanten } from "./shanten.mjs";

export function calculateUkeireWithMelds({
  concealedHand,
  selfMelds = [],
  tableState = null,
  visibleCounts = null,
  ruleConfig = {},
  context = {},
} = {}) {
  const counts = concealedHand;
  const fixedMeldCount = selfMelds.length;
  const currentShanten = calculateStandardShanten(counts, { fixedMeldCount });
  const actualVisibleCounts =
    visibleCounts ??
    (tableState
      ? buildVisibleTileCounts({ hand: counts, tableState }).counts
      : counts);
  const effectiveTiles = [];

  if (currentShanten < 0) {
    return buildResult(currentShanten, effectiveTiles);
  }

  for (let id = 0; id < 34; id += 1) {
    const remaining = Math.max(0, 4 - (actualVisibleCounts[id] ?? 0));
    if (remaining <= 0) continue;

    const afterDraw = addTile(counts, id);
    const shantenAfterDraw = calculateStandardShanten(afterDraw, { fixedMeldCount });
    if (shantenAfterDraw >= currentShanten) continue;

    const win = analyzeWinningHand(afterDraw, { ...context, melds: selfMelds }, ruleConfig);
    effectiveTiles.push({
      id,
      tileId: id,
      tile: tileLabel(id),
      label: tileLabel(id),
      remaining,
      theoreticalCount: Math.max(0, 4 - (counts[id] ?? 0)),
      remainingCount: remaining,
      nextShanten: shantenAfterDraw,
      shantenAfterDraw,
      isWinningDraw: win.isWinning,
      isLegalWin: win.isWinning ? win.isLegalWin : false,
      patterns: win.isWinning ? win.patterns.map((pattern) => pattern.label) : [],
      totalFan: win.isWinning ? win.totalFan : 0,
      explanation: win.isWinning
        ? `摸 ${tileLabel(id)} 后为 ${win.winTypeLabel}，${win.totalFan} Fan。${win.legalityReason}`
        : `摸 ${tileLabel(id)} 后向听降为 ${formatPlainShanten(shantenAfterDraw)}。`,
    });
  }

  return buildResult(currentShanten, effectiveTiles);
}

export function calculateEffectiveDrawsWithMelds(counts, visibleCounts = counts, ruleConfig = {}, context = {}) {
  const selfMelds = getSelfMelds(context);
  return calculateUkeireWithMelds({
    concealedHand: counts,
    selfMelds,
    visibleCounts,
    ruleConfig,
    context,
  });
}

function buildResult(currentShanten, effectiveTiles) {
  const theoreticalCount = effectiveTiles.reduce((sum, draw) => sum + draw.theoreticalCount, 0);
  const remainingCount = effectiveTiles.reduce((sum, draw) => sum + draw.remaining, 0);
  return {
    shanten: currentShanten,
    currentShanten,
    effectiveTiles,
    draws: effectiveTiles,
    totalEffectiveRemaining: remainingCount,
    theoreticalCount,
    remainingCount,
    tileKindCount: effectiveTiles.length,
    errors: [],
    warnings: [],
  };
}

function formatPlainShanten(shanten) {
  if (shanten < 0) return "已胡";
  if (shanten === 0) return "听牌";
  return `${shanten} 向听`;
}
