import {
  calculateEffectiveDraws,
  calculateShanten,
  estimateStructureLoss,
  formatShanten,
  isStandardWinningHand,
  validateHand,
} from "./engine.mjs";
import {
  TILE_TYPES,
  cloneCounts,
  countTiles,
  createEmptyCounts,
  removeTile,
  tileLabel,
} from "./tiles.mjs";

export const STRATEGY_MODES = {
  QUICK_WIN: "quickWin",
  BALANCED: "balanced",
  BIG_HAND: "bigHand",
};

export const STRATEGY_LABELS = {
  [STRATEGY_MODES.QUICK_WIN]: "鸡糊快攻",
  [STRATEGY_MODES.BALANCED]: "平衡胡牌",
  [STRATEGY_MODES.BIG_HAND]: "做大牌",
};

export const DEFAULT_RULE_CONFIG = {
  flowers: false,
  allowChickenHand: true,
  minFan: 0,
  allowSevenPairs: true,
  concealedAddsFan: false,
  selfDrawAddsFan: false,
};

export function mergeRuleConfig(config = {}) {
  return {
    ...DEFAULT_RULE_CONFIG,
    ...config,
    flowers: false,
    minFan: Number(config.minFan ?? DEFAULT_RULE_CONFIG.minFan),
  };
}

export function analyzeStrategy(counts, options = {}) {
  const rules = mergeRuleConfig(options.rules);
  const extraVisibleCounts = options.extraVisibleCounts ?? createEmptyCounts();
  const validation = validateHand(counts);

  if (!validation.ok) {
    return {
      ok: false,
      rules,
      validation,
      current: null,
      fanResult: null,
      candidates: [],
      routes: createEmptyRoutes(),
      errors: validation.errors,
    };
  }

  const visibleCounts = validation.counts.map((count, id) =>
    Math.min(4, count + (extraVisibleCounts[id] ?? 0)),
  );
  const currentShanten = calculateShanten(validation.counts);
  const effectiveDraws = calculateEffectiveDraws(validation.counts, visibleCounts);
  const fanResult = identifyBasicFans(validation.counts, rules);
  const candidates =
    validation.total === 14
      ? buildStrategyCandidates(validation.counts, visibleCounts, rules)
      : [];
  const routes = pickRoutes(candidates);

  return {
    ok: true,
    rules,
    validation,
    current: {
      shanten: currentShanten,
      effectiveDraws,
      isWinning: isStandardWinningHand(validation.counts),
    },
    fanResult,
    candidates,
    routes,
    errors: [],
  };
}

export function identifyBasicFans(counts, rulesInput = {}, context = {}) {
  const rules = mergeRuleConfig(rulesInput);
  const isWinning = isStandardWinningHand(counts);
  const names = [];
  let fan = 0;

  if (!isWinning) {
    const potential = evaluateFanPotential(counts, rules);
    return {
      isWinning: false,
      names: [],
      fan: 0,
      isChickenHand: false,
      legal: false,
      potential,
      reason: "当前尚未胡牌，只显示番型潜力。",
    };
  }

  const flush = getFlushProfile(counts);
  if (flush.type === "pure") {
    names.push("清一色");
    fan += 7;
  } else if (flush.type === "mixed") {
    names.push("混一色");
    fan += 3;
  }

  const patterns = findWinningPatterns(counts);
  if (patterns.some((pattern) => pattern.melds.every((meld) => meld.type === "sequence") && pattern.pairId < 27)) {
    names.push("平胡");
    fan += 1;
  }

  if (patterns.some((pattern) => pattern.melds.every((meld) => meld.type === "triplet"))) {
    names.push("碰碰胡");
    fan += 3;
  }

  const valueTriplets = [27, 28, 29, 30, 31, 32, 33].filter((id) => counts[id] >= 3);
  valueTriplets.forEach((id) => {
    names.push(`${tileLabel(id)}刻`);
    fan += 1;
  });

  if (rules.concealedAddsFan && !context.openMelds) {
    names.push("门清");
    fan += 1;
  }

  if (rules.selfDrawAddsFan && context.selfDraw) {
    names.push("自摸");
    fan += 1;
  }

  const structuralNames = names.filter((name) => name !== "门清" && name !== "自摸");
  const isChickenHand = structuralNames.length === 0;
  if (isChickenHand) {
    names.push("鸡糊");
  }

  const legal = isChickenHand
    ? rules.allowChickenHand && rules.minFan === 0
    : fan >= rules.minFan;

  return {
    isWinning,
    names,
    fan,
    isChickenHand,
    legal,
    potential: evaluateFanPotential(counts, rules),
    reason: legal
      ? `当前 ${fan} Fan，达到最低 ${rules.minFan} Fan。`
      : isChickenHand
        ? "当前是鸡糊；本规则下鸡糊不可胡或最低番数不为 0。"
        : `当前 ${fan} Fan，未达到最低 ${rules.minFan} Fan。`,
  };
}

export function evaluateFanPotential(counts, rulesInput = {}) {
  const rules = mergeRuleConfig(rulesInput);
  const flush = getFlushProfile(counts);
  const pairCount = counts.filter((count) => count >= 2).length;
  const tripletCount = counts.filter((count) => count >= 3).length;
  const honorPairCount = counts.filter((count, id) => id >= 27 && count >= 2).length;
  const labels = [];
  const notes = [];
  let score = 12;

  if (flush.type === "pure") {
    labels.push("清一色");
    notes.push("全手牌集中在一个花色，没有字牌。");
    score += 48;
  } else if (flush.type === "mixed") {
    labels.push("混一色");
    notes.push("只有一个数字花色并带字牌。");
    score += 38;
  } else if (flush.dominantSuitRatio >= 0.68 && flush.dominantSuitCount >= 7) {
    labels.push("清一色/混一色潜力");
    notes.push("单一花色占比高，保留染手空间。");
    score += 24;
  }

  if (tripletCount >= 2 || pairCount >= 4) {
    labels.push("碰碰胡潜力");
    notes.push("对子或刻子密度较高。");
    score += tripletCount * 10 + Math.max(0, pairCount - 2) * 5;
  }

  if (rules.allowSevenPairs && pairCount >= 4) {
    labels.push("七对潜力");
    notes.push("对子数量已接近七对路线。");
    score += 18;
  }

  if (honorPairCount > 0) {
    labels.push("风箭牌");
    notes.push("字牌对子或刻子可转役牌/碰碰胡。");
    score += honorPairCount * 7;
  }

  if (labels.length === 0) {
    labels.push(rules.allowChickenHand ? "鸡糊快攻" : "平胡基础");
    notes.push(rules.allowChickenHand ? "未见明显大牌条件，速度价值更高。" : "鸡糊关闭，需要保留至少 1 Fan 的可能。");
    score += rules.allowChickenHand ? 8 : 4;
  }

  return {
    labels: [...new Set(labels)],
    notes,
    score: clamp(Math.round(score), 0, 100),
    pairCount,
    tripletCount,
    flush,
  };
}

function buildStrategyCandidates(counts, visibleCounts, rules) {
  const candidates = [];

  for (let discardId = 0; discardId < 34; discardId += 1) {
    if (counts[discardId] === 0) {
      continue;
    }

    const afterDiscard = removeTile(counts, discardId);
    const shantenAfter = calculateShanten(afterDiscard);
    const effectiveDraws = calculateEffectiveDraws(afterDiscard, visibleCounts);
    const fanPotential = evaluateFanPotential(afterDiscard, rules);
    const structureLoss = estimateStructureLoss(counts, discardId);
    const breakdown = scoreCandidateParts({
      shantenAfter,
      effectiveDraws,
      fanPotential,
      structureLoss,
      rules,
    });
    const routeScores = {
      [STRATEGY_MODES.QUICK_WIN]: Math.round(
        breakdown.speed * 0.54 + breakdown.effective * 0.31 + breakdown.ruleFit * 0.1 + breakdown.structure * 0.05,
      ),
      [STRATEGY_MODES.BALANCED]: Math.round(
        breakdown.speed * 0.33 +
          breakdown.effective * 0.25 +
          breakdown.fanPotential * 0.24 +
          breakdown.structure * 0.1 +
          breakdown.ruleFit * 0.08,
      ),
      [STRATEGY_MODES.BIG_HAND]: Math.round(
        breakdown.fanPotential * 0.52 +
          breakdown.structure * 0.18 +
          breakdown.speed * 0.14 +
          breakdown.effective * 0.1 +
          breakdown.ruleFit * 0.06,
      ),
    };

    candidates.push({
      discardId,
      discardLabel: tileLabel(discardId),
      shantenAfter,
      effectiveDraws,
      fanPotential,
      structureLoss,
      breakdown,
      routeScores,
      explanations: {
        [STRATEGY_MODES.QUICK_WIN]: explainCandidate(STRATEGY_MODES.QUICK_WIN, {
          discardId,
          shantenAfter,
          effectiveDraws,
          fanPotential,
          structureLoss,
          breakdown,
          rules,
        }),
        [STRATEGY_MODES.BALANCED]: explainCandidate(STRATEGY_MODES.BALANCED, {
          discardId,
          shantenAfter,
          effectiveDraws,
          fanPotential,
          structureLoss,
          breakdown,
          rules,
        }),
        [STRATEGY_MODES.BIG_HAND]: explainCandidate(STRATEGY_MODES.BIG_HAND, {
          discardId,
          shantenAfter,
          effectiveDraws,
          fanPotential,
          structureLoss,
          breakdown,
          rules,
        }),
      },
    });
  }

  return candidates.sort((left, right) => {
    return (
      right.routeScores[STRATEGY_MODES.BALANCED] -
        left.routeScores[STRATEGY_MODES.BALANCED] ||
      left.shantenAfter - right.shantenAfter ||
      right.effectiveDraws.remainingCount - left.effectiveDraws.remainingCount ||
      left.discardId - right.discardId
    );
  });
}

function scoreCandidateParts({ shantenAfter, effectiveDraws, fanPotential, structureLoss, rules }) {
  const speed = clamp(100 - Math.max(0, shantenAfter) * 28, 0, 100);
  const effective = clamp(effectiveDraws.remainingCount * 4 + effectiveDraws.draws.length * 5, 0, 100);
  const structure = clamp(100 - structureLoss * 12, 0, 100);
  const fanScore = fanPotential.score;
  const ruleFit =
    rules.allowChickenHand && rules.minFan === 0
      ? 92
      : fanScore >= 38
        ? 82
        : 48;

  return {
    speed: Math.round(speed),
    effective: Math.round(effective),
    fanPotential: Math.round(fanScore),
    structure: Math.round(structure),
    ruleFit: Math.round(ruleFit),
  };
}

function pickRoutes(candidates) {
  const routes = createEmptyRoutes();
  Object.values(STRATEGY_MODES).forEach((mode) => {
    const best = [...candidates].sort((left, right) => {
      return (
        right.routeScores[mode] - left.routeScores[mode] ||
        left.shantenAfter - right.shantenAfter ||
        right.effectiveDraws.remainingCount - left.effectiveDraws.remainingCount
      );
    })[0];
    routes[mode] = best
      ? {
          mode,
          label: STRATEGY_LABELS[mode],
          candidate: best,
          summary: buildRouteSummary(mode, best),
        }
      : null;
  });
  return routes;
}

function buildRouteSummary(mode, candidate) {
  if (mode === STRATEGY_MODES.QUICK_WIN) {
    return `打 ${candidate.discardLabel} 后为 ${formatShanten(candidate.shantenAfter)}，实际进张 ${candidate.effectiveDraws.remainingCount} 张，优先保证速度。`;
  }
  if (mode === STRATEGY_MODES.BIG_HAND) {
    return `打 ${candidate.discardLabel} 保留 ${candidate.fanPotential.labels.join("、")}，大牌潜力 ${candidate.breakdown.fanPotential}。`;
  }
  return `打 ${candidate.discardLabel}，速度 ${candidate.breakdown.speed}、进张 ${candidate.breakdown.effective}、番型 ${candidate.breakdown.fanPotential} 较均衡。`;
}

function explainCandidate(mode, data) {
  const { discardId, shantenAfter, effectiveDraws, fanPotential, structureLoss, breakdown, rules } = data;
  const drawText = formatDraws(effectiveDraws);
  const ruleText =
    rules.allowChickenHand && rules.minFan === 0
      ? "当前规则允许 0 Fan 鸡糊，快攻路线可成立。"
      : `当前最低 ${rules.minFan} Fan，鸡糊需要转成有番路线。`;
  const structureText =
    structureLoss <= 2
      ? "这张牌对现有搭子破坏较小。"
      : structureLoss <= 5
        ? "会损失少量连接，但仍可接受。"
        : "会拆掉较强连接，需要确认收益足够。";

  if (mode === STRATEGY_MODES.QUICK_WIN) {
    return `快攻建议打 ${tileLabel(discardId)}：打后 ${formatShanten(shantenAfter)}，${drawText}${ruleText}`;
  }

  if (mode === STRATEGY_MODES.BIG_HAND) {
    return `大牌路线打 ${tileLabel(discardId)}：保留 ${fanPotential.labels.join("、")}，番型潜力 ${breakdown.fanPotential}。${structureText}`;
  }

  return `平衡建议打 ${tileLabel(discardId)}：打后 ${formatShanten(shantenAfter)}，${drawText}番型保留 ${fanPotential.labels.join("、")}，${structureText}`;
}

function formatDraws(effectiveDraws) {
  if (!effectiveDraws.draws.length) {
    return "暂无直接降向听进张。";
  }
  const drawNames = effectiveDraws.draws
    .slice(0, 8)
    .map((draw) => `${draw.label}${draw.remainingCount}`)
    .join("、");
  return `有效进张 ${drawNames}，实际剩余 ${effectiveDraws.remainingCount} 张。`;
}

function createEmptyRoutes() {
  return {
    [STRATEGY_MODES.QUICK_WIN]: null,
    [STRATEGY_MODES.BALANCED]: null,
    [STRATEGY_MODES.BIG_HAND]: null,
  };
}

function getFlushProfile(counts) {
  const suitCounts = { wan: 0, tong: 0, suo: 0 };
  let honorCount = 0;

  counts.forEach((count, id) => {
    const tile = TILE_TYPES[id];
    if (tile.suit in suitCounts) {
      suitCounts[tile.suit] += count;
    } else {
      honorCount += count;
    }
  });

  const suitedCounts = Object.values(suitCounts);
  const suitedKinds = suitedCounts.filter((count) => count > 0).length;
  const suitedTotal = suitedCounts.reduce((sum, count) => sum + count, 0);
  const dominantSuitCount = Math.max(...suitedCounts);
  const dominantSuitRatio = suitedTotal ? dominantSuitCount / suitedTotal : 0;

  return {
    type:
      suitedKinds === 1 && honorCount === 0
        ? "pure"
        : suitedKinds === 1 && honorCount > 0
          ? "mixed"
          : "none",
    suitCounts,
    honorCount,
    dominantSuitCount,
    dominantSuitRatio,
  };
}

function findWinningPatterns(counts) {
  if (countTiles(counts) % 3 !== 2) {
    return [];
  }

  const patterns = [];
  for (let pairId = 0; pairId < 34; pairId += 1) {
    if (counts[pairId] < 2) {
      continue;
    }
    const rest = cloneCounts(counts);
    rest[pairId] -= 2;
    collectMeldPatterns(rest, [], pairId, patterns);
  }
  return patterns;
}

function collectMeldPatterns(counts, melds, pairId, patterns) {
  const first = counts.findIndex((count) => count > 0);
  if (first === -1) {
    patterns.push({ pairId, melds });
    return;
  }

  if (counts[first] >= 3) {
    counts[first] -= 3;
    collectMeldPatterns(counts, [...melds, { type: "triplet", id: first }], pairId, patterns);
    counts[first] += 3;
  }

  if (first < 27 && first % 9 <= 6 && counts[first + 1] > 0 && counts[first + 2] > 0) {
    counts[first] -= 1;
    counts[first + 1] -= 1;
    counts[first + 2] -= 1;
    collectMeldPatterns(
      counts,
      [...melds, { type: "sequence", ids: [first, first + 1, first + 2] }],
      pairId,
      patterns,
    );
    counts[first] += 1;
    counts[first + 1] += 1;
    counts[first + 2] += 1;
  }
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
