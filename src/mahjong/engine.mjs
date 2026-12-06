import {
  TILE_TYPES,
  addTile,
  canStartSequence,
  cloneCounts,
  countTiles,
  createEmptyCounts,
  expandCounts,
  removeTile,
  sortTileIds,
  tileLabel,
} from "./tiles.mjs";

export function validateHand(counts) {
  const errors = [];
  const normalizedCounts = Array.from({ length: 34 }, (_, id) =>
    Number.isInteger(counts?.[id]) ? counts[id] : 0,
  );
  const total = countTiles(normalizedCounts);

  if (!Array.isArray(counts) || counts.length !== 34) {
    errors.push("手牌统计必须包含 34 种牌。");
  }

  normalizedCounts.forEach((count, id) => {
    if (!Number.isInteger(count) || count < 0) {
      errors.push(`${tileLabel(id)} 的数量必须是非负整数。`);
    }
    if (count > 4) {
      errors.push(`${tileLabel(id)} 超过 4 张。`);
    }
  });

  if (total !== 13 && total !== 14) {
    errors.push(`当前 ${total} 张；本阶段只分析 13 或 14 张暗手牌。`);
  }

  return {
    ok: errors.length === 0,
    errors,
    total,
    sortedTileIds: sortTileIds(expandCounts(normalizedCounts)),
    counts: cloneCounts(normalizedCounts),
  };
}

export function isStandardWinningHand(counts) {
  if (countTiles(counts) % 3 !== 2) {
    return false;
  }

  for (let pairId = 0; pairId < 34; pairId += 1) {
    if (counts[pairId] < 2) {
      continue;
    }
    const rest = removeTile(removeTile(counts, pairId), pairId);
    if (canFormAllMelds(rest)) {
      return true;
    }
  }

  return false;
}

export function calculateShanten(counts) {
  let best = 8;
  const memo = new Set();

  function updateBest(melds, partials, hasPair) {
    const cappedMelds = Math.min(melds, 4);
    const cappedPartials = Math.min(partials, 4 - cappedMelds);
    const shanten = 8 - cappedMelds * 2 - cappedPartials - (hasPair ? 1 : 0);
    best = Math.min(best, shanten);
  }

  function search(current, melds, partials, hasPair) {
    const first = current.findIndex((count) => count > 0);
    if (first === -1) {
      updateBest(melds, partials, hasPair);
      return;
    }

    const key = `${current.join("")}|${melds}|${partials}|${hasPair ? 1 : 0}`;
    if (memo.has(key)) {
      return;
    }
    memo.add(key);

    if (current[first] >= 3) {
      current[first] -= 3;
      search(current, melds + 1, partials, hasPair);
      current[first] += 3;
    }

    if (canStartSequence(first) && current[first + 1] > 0 && current[first + 2] > 0) {
      current[first] -= 1;
      current[first + 1] -= 1;
      current[first + 2] -= 1;
      search(current, melds + 1, partials, hasPair);
      current[first] += 1;
      current[first + 1] += 1;
      current[first + 2] += 1;
    }

    if (current[first] >= 2) {
      current[first] -= 2;
      if (!hasPair) {
        search(current, melds, partials, true);
      }
      search(current, melds, partials + 1, hasPair);
      current[first] += 2;
    }

    if (canMakeAdjacentPartial(current, first)) {
      current[first] -= 1;
      current[first + 1] -= 1;
      search(current, melds, partials + 1, hasPair);
      current[first] += 1;
      current[first + 1] += 1;
    }

    if (canMakeClosedPartial(current, first)) {
      current[first] -= 1;
      current[first + 2] -= 1;
      search(current, melds, partials + 1, hasPair);
      current[first] += 1;
      current[first + 2] += 1;
    }

    current[first] -= 1;
    search(current, melds, partials, hasPair);
    current[first] += 1;
  }

  search(cloneCounts(counts), 0, 0, false);
  return best;
}

export function calculateEffectiveDraws(counts, visibleCounts = counts) {
  const currentShanten = calculateShanten(counts);
  const draws = [];

  if (currentShanten < 0) {
    return {
      currentShanten,
      draws,
      theoreticalCount: 0,
      remainingCount: 0,
    };
  }

  for (let id = 0; id < 34; id += 1) {
    if ((visibleCounts[id] ?? 0) >= 4) {
      continue;
    }

    const nextCounts = addTile(counts, id);
    const nextShanten = calculateShanten(nextCounts);
    if (nextShanten < currentShanten) {
      draws.push({
        id,
        label: tileLabel(id),
        nextShanten,
        theoreticalCount: Math.max(0, 4 - counts[id]),
        remainingCount: Math.max(0, 4 - (visibleCounts[id] ?? 0)),
      });
    }
  }

  return {
    currentShanten,
    draws,
    theoreticalCount: draws.reduce((sum, draw) => sum + draw.theoreticalCount, 0),
    remainingCount: draws.reduce((sum, draw) => sum + draw.remainingCount, 0),
  };
}

export function recommendDiscards(counts, extraVisibleCounts = createEmptyCounts()) {
  const validation = validateHand(counts);
  if (!validation.ok) {
    return {
      ok: false,
      errors: validation.errors,
      candidates: [],
      recommended: null,
    };
  }

  if (validation.total !== 14) {
    return {
      ok: false,
      errors: ["弃牌推荐需要 14 张手牌。13 张时请先摸牌或只查看当前向听与进张。"],
      candidates: [],
      recommended: null,
    };
  }

  const visibleCounts = counts.map((count, id) => Math.min(4, count + (extraVisibleCounts[id] ?? 0)));
  const candidates = [];

  for (let discardId = 0; discardId < 34; discardId += 1) {
    if (counts[discardId] === 0) {
      continue;
    }

    const afterDiscard = removeTile(counts, discardId);
    const shantenAfter = calculateShanten(afterDiscard);
    const effectiveDraws = calculateEffectiveDraws(afterDiscard, visibleCounts);
    const structureLoss = estimateStructureLoss(counts, discardId);
    const score =
      (8 - shantenAfter) * 1000 +
      effectiveDraws.remainingCount * 12 +
      effectiveDraws.draws.length * 3 -
      structureLoss * 4;

    candidates.push({
      discardId,
      discardLabel: tileLabel(discardId),
      shantenAfter,
      effectiveDraws,
      structureLoss,
      score,
      explanation: buildRecommendationExplanation({
        discardId,
        shantenAfter,
        effectiveDraws,
        structureLoss,
      }),
    });
  }

  candidates.sort(
    (left, right) =>
      right.score - left.score ||
      left.shantenAfter - right.shantenAfter ||
      right.effectiveDraws.remainingCount - left.effectiveDraws.remainingCount ||
      left.discardId - right.discardId,
  );

  return {
    ok: true,
    errors: [],
    candidates,
    recommended: candidates[0] ?? null,
  };
}

export function analyzeHand(counts, extraVisibleCounts = createEmptyCounts()) {
  const validation = validateHand(counts);

  if (!validation.ok) {
    return {
      validation,
      isWinning: false,
      shanten: null,
      effectiveDraws: null,
      discardAdvice: {
        ok: false,
        errors: validation.errors,
        candidates: [],
        recommended: null,
      },
    };
  }

  const visibleCounts = validation.counts.map((count, id) =>
    Math.min(4, count + (extraVisibleCounts[id] ?? 0)),
  );
  const shanten = calculateShanten(validation.counts);
  const effectiveDraws = calculateEffectiveDraws(validation.counts, visibleCounts);
  const discardAdvice =
    validation.total === 14 ? recommendDiscards(validation.counts, extraVisibleCounts) : null;

  return {
    validation,
    isWinning: isStandardWinningHand(validation.counts),
    shanten,
    effectiveDraws,
    discardAdvice,
  };
}

export function formatShanten(shanten) {
  if (shanten === null || shanten === undefined) {
    return "-";
  }
  if (shanten < 0) {
    return "已胡";
  }
  if (shanten === 0) {
    return "听牌";
  }
  return `${shanten} 向听`;
}

function canFormAllMelds(counts) {
  const first = counts.findIndex((count) => count > 0);
  if (first === -1) {
    return true;
  }

  if (counts[first] >= 3) {
    counts[first] -= 3;
    if (canFormAllMelds(counts)) {
      counts[first] += 3;
      return true;
    }
    counts[first] += 3;
  }

  if (canStartSequence(first) && counts[first + 1] > 0 && counts[first + 2] > 0) {
    counts[first] -= 1;
    counts[first + 1] -= 1;
    counts[first + 2] -= 1;
    if (canFormAllMelds(counts)) {
      counts[first] += 1;
      counts[first + 1] += 1;
      counts[first + 2] += 1;
      return true;
    }
    counts[first] += 1;
    counts[first + 1] += 1;
    counts[first + 2] += 1;
  }

  return false;
}

function canMakeAdjacentPartial(counts, id) {
  return id < 27 && id % 9 <= 7 && counts[id + 1] > 0;
}

function canMakeClosedPartial(counts, id) {
  return id < 27 && id % 9 <= 6 && counts[id + 2] > 0;
}

export function estimateStructureLoss(counts, discardId) {
  const before = tileConnectionScore(counts, discardId);
  const after = tileConnectionScore(removeTile(counts, discardId), discardId);
  return Math.max(0, before - after);
}

function tileConnectionScore(counts, id) {
  const tile = TILE_TYPES[id];
  let score = 0;

  if (counts[id] >= 2) {
    score += 3;
  }
  if (counts[id] >= 3) {
    score += 2;
  }

  if (tile.isHonor) {
    return score;
  }

  const suitStart = Math.floor(id / 9) * 9;
  const rankIndex = id - suitStart;
  for (const offset of [-2, -1, 1, 2]) {
    const otherRank = rankIndex + offset;
    if (otherRank >= 0 && otherRank < 9) {
      score += counts[suitStart + otherRank] * (Math.abs(offset) === 1 ? 2 : 1);
    }
  }
  return score;
}

function buildRecommendationExplanation({ discardId, shantenAfter, effectiveDraws, structureLoss }) {
  const draws = effectiveDraws.draws
    .slice(0, 8)
    .map((draw) => `${draw.label}${draw.remainingCount}`)
    .join("、");
  const drawText = draws
    ? `有效进张包括 ${draws}，实际剩余 ${effectiveDraws.remainingCount} 张。`
    : "打出后暂时没有能直接降低向听的进张。";
  const structureText =
    structureLoss <= 2
      ? "这张牌对顺子、对子结构贡献较低。"
      : structureLoss <= 5
        ? "会损失少量连接价值，但整体进张更重要。"
        : "会拆掉较强连接，只有在向听或进张优势明显时才推荐。";

  return `推荐考虑打 ${tileLabel(discardId)}：打出后为 ${formatShanten(shantenAfter)}。${drawText}${structureText}`;
}
