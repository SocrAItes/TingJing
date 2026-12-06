import { addTile, cloneCounts, countTiles, createEmptyCounts, tileLabel } from "./tiles.mjs";
import { buildLegality, normalizeRuleConfig } from "./rules.mjs";
import {
  decomposeStandardWin,
  describeStandardDecomposition,
  getSuitProfile,
  isSevenPairs,
  isThirteenOrphans,
} from "./patterns.mjs";
import {
  combineCountsWithMelds,
  getReadyConcealedTileCount,
  getSelfMelds,
  isConcealedHand,
  normalizeMelds,
  validateConcealedCountForWin,
} from "./melds.mjs";

export function analyzeWinningHand(counts, context = {}, ruleConfig = {}) {
  const rules = normalizeRuleConfig(ruleConfig);
  const melds = getSelfMelds(context);
  const countCheck = validateConcealedCountForWin(counts, melds);
  if (!countCheck.isValid) {
    return emptyWin(countCheck.errors.join(" "));
  }

  const analyses = [];
  const standard = decomposeStandardWin(counts, melds);
  const sevenPairs = isSevenPairs(counts, rules, melds);
  const thirteenOrphans = isThirteenOrphans(counts, rules, melds);

  if (standard.isMatch) {
    analyses.push(scoreStandardWin(counts, standard, context, rules, melds));
  }
  if (sevenPairs.isMatch) {
    analyses.push(scoreSpecialWin("sevenPairs", counts, sevenPairs, context, rules, melds));
  }
  if (thirteenOrphans.isMatch) {
    analyses.push(scoreSpecialWin("thirteenOrphans", counts, thirteenOrphans, context, rules, melds));
  }

  if (!analyses.length) {
    return emptyWin("当前手牌未成胡牌。", countCheck);
  }

  analyses.sort(
    (left, right) =>
      Number(right.isLegalWin) - Number(left.isLegalWin) ||
      right.totalFan - left.totalFan ||
      winTypeRank(right.winType) - winTypeRank(left.winType),
  );

  return {
    ...analyses[0],
    alternatives: analyses,
    concealedTileCount: countCheck.actual,
    meldCount: countCheck.meldCount,
  };
}

export function isLegalWinningHand(counts, context = {}, ruleConfig = {}) {
  return analyzeWinningHand(counts, context, ruleConfig);
}

export function analyzeWaits(countsReady, visibleCounts = countsReady, ruleConfig = {}, context = {}) {
  const melds = getSelfMelds(context);
  const expectedReady = getReadyConcealedTileCount(melds);
  if (countTiles(countsReady) !== expectedReady) {
    return {
      waits: [],
      legalWaitCount: 0,
      illegalWaitCount: 0,
      totalRemainingLegal: 0,
      totalRemainingAll: 0,
      expectedReady,
      errors: [`当前暗手 ${countTiles(countsReady)} 张，${melds.length} 组副露的听牌状态需要 ${expectedReady} 张暗手。`],
      warnings: [],
    };
  }

  const waits = [];
  for (let id = 0; id < 34; id += 1) {
    const remaining = Math.max(0, 4 - (visibleCounts[id] ?? countsReady[id] ?? 0));
    if (remaining <= 0) continue;

    const winningCounts = addTile(countsReady, id);
    const win = analyzeWinningHand(winningCounts, context, ruleConfig);
    if (!win.isWinning) continue;

    waits.push({
      tileId: id,
      tile: tileLabel(id),
      label: tileLabel(id),
      remaining,
      winType: win.winType,
      winTypeLabel: win.winTypeLabel,
      totalFan: win.totalFan,
      patterns: win.patterns.map((pattern) => pattern.label),
      isLegalWin: win.isLegalWin,
      reason: `胡 ${tileLabel(id)} 后为 ${win.winTypeLabel}，${win.totalFan} Fan。${win.legalityReason}`,
      legalityReason: win.legalityReason,
    });
  }

  return {
    waits,
    legalWaitCount: waits.filter((wait) => wait.isLegalWin).length,
    illegalWaitCount: waits.filter((wait) => !wait.isLegalWin).length,
    totalRemainingLegal: waits
      .filter((wait) => wait.isLegalWin)
      .reduce((sum, wait) => sum + wait.remaining, 0),
    totalRemainingAll: waits.reduce((sum, wait) => sum + wait.remaining, 0),
    expectedReady,
    errors: [],
    warnings: [],
  };
}

export function makeVisibleCounts(counts, extraVisibleCounts = createEmptyCounts()) {
  return counts.map((count, id) => Math.min(4, count + (extraVisibleCounts[id] ?? 0)));
}

function scoreStandardWin(counts, standard, context, rules, melds) {
  const decomposition = describeStandardDecomposition(standard.best);
  const patterns = [];
  const combinedCounts = combineCountsWithMelds(counts, melds);
  const suitProfile = getSuitProfile(combinedCounts);

  if (suitProfile.isPureOneSuit) {
    patterns.push(pattern("pure-one-suit", "清一色", rules.fanValues.pureOneSuit, "暗手与副露全部来自同一花色，且不含字牌。"));
  } else if (suitProfile.isMixedOneSuit) {
    patterns.push(pattern("mixed-one-suit", "混一色", rules.fanValues.mixedOneSuit, "暗手与副露只有一种数牌花色，并带字牌。"));
  }

  if (decomposition.isAllPongs) {
    patterns.push(pattern("all-pongs", "碰碰胡", rules.fanValues.allPongs, "暗手与副露均由刻子或杠子组成。"));
  } else if (decomposition.isAllChows && melds.every((meld) => meld.type === "chow")) {
    patterns.push(pattern("all-chows", "平胡", rules.fanValues.allChows, "标准胡牌中面子全部为顺子。"));
  }

  decomposition.melds
    .filter((meld) => meld.type === "pong" || meld.type === "kong")
    .forEach((meld) => {
      const id = meld.tiles[0];
      const tile = id >= 31 ? "dragon" : id >= 27 ? "wind" : null;
      if (tile === "dragon") {
        patterns.push(pattern(`dragon-pong-${id}`, `${tileLabel(id)}刻`, rules.fanValues.dragonPong, "箭牌刻子计基础番。"));
      } else if (tile === "wind") {
        patterns.push(pattern(`wind-pong-${id}`, `${tileLabel(id)}刻`, windPongFan(id, context, rules), "风牌刻子计基础番。"));
      }
    });

  addBonusPatterns(patterns, context, rules, melds);
  return finalizeWin({
    counts,
    melds,
    winType: "standard",
    winTypeLabel: "普通胡",
    decomposition,
    patterns,
    ruleConfig: rules,
  });
}

function scoreSpecialWin(winType, counts, match, context, rules, melds) {
  const id = winType === "sevenPairs" ? "seven-pairs" : "thirteen-orphans";
  const label = winType === "sevenPairs" ? "七对" : "十三幺";
  const fan = winType === "sevenPairs" ? rules.fanValues.sevenPairs : rules.fanValues.thirteenOrphans;
  const explanation =
    winType === "sevenPairs"
      ? "14 张暗手由 7 个对子组成。"
      : "具备全部 13 种幺九字牌，并有其中一种成对子。";
  const patterns = [pattern(id, label, fan, explanation)];
  addBonusPatterns(patterns, context, rules, melds);

  return finalizeWin({
    counts,
    melds,
    winType,
    winTypeLabel: label,
    decomposition: match,
    patterns,
    ruleConfig: rules,
  });
}

function finalizeWin({ counts, melds, winType, winTypeLabel, decomposition, patterns, ruleConfig }) {
  const scoringPatterns = patterns.filter((item) => item.fan > 0);
  const isChickenHand = scoringPatterns.length === 0;
  const finalPatterns = isChickenHand
    ? [pattern("chicken-hand", "鸡糊", ruleConfig.fanValues.chickenHand, "胡牌成立，但没有任何计番番型。")]
    : patterns;
  const totalFan = finalPatterns.reduce((sum, item) => sum + item.fan, 0);
  const legality = buildLegality({
    isWinning: true,
    totalFan,
    isChickenHand,
    patterns: finalPatterns,
    ruleConfig,
  });

  return {
    isWinning: true,
    winType,
    winTypeLabel,
    decomposition,
    counts: cloneCounts(counts),
    melds: normalizeMelds(melds),
    concealedState: isConcealedHand({ melds }),
    patterns: finalPatterns,
    totalFan,
    isChickenHand,
    ...legality,
  };
}

function addBonusPatterns(patterns, context, rules, melds) {
  const concealed = isConcealedHand({ melds });
  if (rules.concealedAddsFan && concealed.isConcealed) {
    patterns.push(pattern("concealed", "门清", rules.fanValues.concealed, concealed.reason));
  }
  if (rules.selfDrawAddsFan && (context.selfDraw || context.winBy === "selfDraw")) {
    patterns.push(pattern("self-draw", "自摸", rules.fanValues.selfDraw, "当前按自摸加番规则计入。"));
  }
}

function windPongFan(id, context, rules) {
  let fan = 1;
  if (context.seatWindId === id) fan = Math.max(fan, rules.fanValues.seatWindPong);
  if (context.roundWindId === id) fan = Math.max(fan, rules.fanValues.roundWindPong);
  return fan;
}

function pattern(id, label, fan, explanation) {
  return { id, label, fan, status: "complete", explanation };
}

function winTypeRank(winType) {
  return { standard: 1, sevenPairs: 2, thirteenOrphans: 3 }[winType] ?? 0;
}

function emptyWin(reason, countCheck = null) {
  return {
    isWinning: false,
    winType: null,
    winTypeLabel: null,
    decomposition: null,
    patterns: [],
    totalFan: 0,
    isChickenHand: false,
    isLegalWin: false,
    legalityReason: reason,
    alternatives: [],
    concealedTileCount: countCheck?.actual ?? null,
    meldCount: countCheck?.meldCount ?? 0,
  };
}
