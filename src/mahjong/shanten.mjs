import {
  canStartSequence,
  cloneCounts,
  countTiles,
  tileLabel,
} from "./tiles.mjs";
import { normalizeMelds } from "./melds.mjs";

export const HAND_PHASES = Object.freeze({
  COMPLETE_HAND: "completeHand",
  BEFORE_DISCARD: "beforeDiscard",
  AFTER_DISCARD: "afterDiscard",
});

export function getConcealedHandRequirement({ selfMelds = [], phase = HAND_PHASES.COMPLETE_HAND } = {}) {
  const fixedMeldCount = normalizeMelds(selfMelds).length;
  const base = phase === HAND_PHASES.AFTER_DISCARD ? 13 : 14;
  return {
    phase,
    fixedMeldCount,
    concealedTileCount: Math.max(0, base - fixedMeldCount * 3),
    remainingMeldsNeeded: Math.max(0, 4 - fixedMeldCount),
  };
}

export function classifyConcealedHandPhase(counts, selfMelds = []) {
  const total = countTiles(counts);
  const beforeDiscard = getConcealedHandRequirement({
    selfMelds,
    phase: HAND_PHASES.BEFORE_DISCARD,
  });
  const afterDiscard = getConcealedHandRequirement({
    selfMelds,
    phase: HAND_PHASES.AFTER_DISCARD,
  });
  const fixedMeldCount = beforeDiscard.fixedMeldCount;

  if (fixedMeldCount > 4) {
    return phaseResult({
      phase: "invalid",
      total,
      fixedMeldCount,
      expectedBeforeDiscard: beforeDiscard.concealedTileCount,
      expectedAfterDiscard: afterDiscard.concealedTileCount,
      isValid: false,
      error: "副露超过 4 组，无法组成标准胡牌。",
    });
  }

  if (total === beforeDiscard.concealedTileCount) {
    return phaseResult({
      phase: HAND_PHASES.BEFORE_DISCARD,
      phaseLabel: "待弃牌 / 胡牌判断",
      total,
      fixedMeldCount,
      expectedBeforeDiscard: beforeDiscard.concealedTileCount,
      expectedAfterDiscard: afterDiscard.concealedTileCount,
      isValid: true,
    });
  }

  if (total === afterDiscard.concealedTileCount) {
    return phaseResult({
      phase: HAND_PHASES.AFTER_DISCARD,
      phaseLabel: "听牌 / 等待摸牌",
      total,
      fixedMeldCount,
      expectedBeforeDiscard: beforeDiscard.concealedTileCount,
      expectedAfterDiscard: afterDiscard.concealedTileCount,
      isValid: true,
    });
  }

  return phaseResult({
    phase: "invalid",
    phaseLabel: "张数不匹配",
    total,
    fixedMeldCount,
    expectedBeforeDiscard: beforeDiscard.concealedTileCount,
    expectedAfterDiscard: afterDiscard.concealedTileCount,
    isValid: false,
    error: `当前有 ${fixedMeldCount} 组副露，待弃牌 / 胡牌判断应为 ${beforeDiscard.concealedTileCount} 张暗手，听牌状态应为 ${afterDiscard.concealedTileCount} 张暗手，当前为 ${total} 张。`,
  });
}

export function validateConcealedHandPhase(counts, selfMelds = []) {
  const phase = classifyConcealedHandPhase(counts, selfMelds);
  const errors = [];
  const normalizedCounts = Array.from({ length: 34 }, (_, id) =>
    Number.isInteger(counts?.[id]) ? counts[id] : 0,
  );

  if (!Array.isArray(counts) || counts.length !== 34) {
    errors.push("暗手统计必须包含 34 种牌。");
  }
  normalizedCounts.forEach((count, id) => {
    if (!Number.isInteger(count) || count < 0) {
      errors.push(`${tileLabel(id)} 的数量必须是非负整数。`);
    }
    if (count > 4) {
      errors.push(`${tileLabel(id)} 超过 4 张。`);
    }
  });
  if (!phase.isValid) {
    errors.push(phase.error);
  }

  return {
    ok: errors.length === 0,
    errors,
    total: phase.total,
    phase,
    counts: cloneCounts(normalizedCounts),
  };
}

export function calculateStandardShanten(counts, { fixedMeldCount = 0 } = {}) {
  let best = 8;
  const memo = new Set();
  const fixed = Math.max(0, Math.min(4, fixedMeldCount));

  function updateBest(concealedMelds, partials, hasPair) {
    const completedMelds = Math.min(4, fixed + concealedMelds);
    const cappedPartials = Math.min(partials, 4 - completedMelds);
    const shanten = 8 - completedMelds * 2 - cappedPartials - (hasPair ? 1 : 0);
    best = Math.min(best, shanten);
  }

  function search(current, concealedMelds, partials, hasPair) {
    const first = current.findIndex((count) => count > 0);
    if (first === -1) {
      updateBest(concealedMelds, partials, hasPair);
      return;
    }

    const key = `${current.join("")}|${concealedMelds}|${partials}|${hasPair ? 1 : 0}`;
    if (memo.has(key)) return;
    memo.add(key);

    if (current[first] >= 3) {
      current[first] -= 3;
      search(current, concealedMelds + 1, partials, hasPair);
      current[first] += 3;
    }

    if (canStartSequence(first) && current[first + 1] > 0 && current[first + 2] > 0) {
      current[first] -= 1;
      current[first + 1] -= 1;
      current[first + 2] -= 1;
      search(current, concealedMelds + 1, partials, hasPair);
      current[first] += 1;
      current[first + 1] += 1;
      current[first + 2] += 1;
    }

    if (current[first] >= 2) {
      current[first] -= 2;
      if (!hasPair) search(current, concealedMelds, partials, true);
      search(current, concealedMelds, partials + 1, hasPair);
      current[first] += 2;
    }

    if (canMakeAdjacentPartial(current, first)) {
      current[first] -= 1;
      current[first + 1] -= 1;
      search(current, concealedMelds, partials + 1, hasPair);
      current[first] += 1;
      current[first + 1] += 1;
    }

    if (canMakeClosedPartial(current, first)) {
      current[first] -= 1;
      current[first + 2] -= 1;
      search(current, concealedMelds, partials + 1, hasPair);
      current[first] += 1;
      current[first + 2] += 1;
    }

    current[first] -= 1;
    search(current, concealedMelds, partials, hasPair);
    current[first] += 1;
  }

  search(cloneCounts(counts), 0, 0, false);
  return best;
}

function phaseResult(result) {
  return {
    phaseLabel: result.phaseLabel ?? result.phase,
    error: null,
    ...result,
  };
}

function canMakeAdjacentPartial(counts, id) {
  return id < 27 && id % 9 <= 7 && counts[id + 1] > 0;
}

function canMakeClosedPartial(counts, id) {
  return id < 27 && id % 9 <= 6 && counts[id + 2] > 0;
}
