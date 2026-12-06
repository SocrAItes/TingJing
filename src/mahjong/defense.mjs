import {
  TILE_TYPES,
  createEmptyCounts,
  isTerminalOrHonor,
  tileLabel,
  tileShort,
} from "./tiles.mjs";
import {
  OPPONENT_SEATS,
  buildVisibleTileCounts,
  normalizeTableState,
  normalizeTileId,
} from "./table.mjs";

const RISK_LEVELS = [
  { level: "safe", label: "安全", max: 20 },
  { level: "low", label: "低危", max: 45 },
  { level: "medium", label: "中危", max: 70 },
  { level: "high", label: "高危", max: 100 },
];

const SUIT_LABELS = { wan: "万子", tong: "筒子", suo: "索子" };

export function analyzeOpponentIntent(opponentInput, tableState = {}) {
  const normalized = normalizeTableState(tableState);
  const opponent =
    normalized.opponents.find((item) => item.id === opponentInput?.id) ??
    normalizeSingleOpponent(opponentInput);
  const meldSuitCounts = { wan: 0, tong: 0, suo: 0 };
  const discardSuitCounts = { wan: 0, tong: 0, suo: 0 };
  const honorPongs = [];
  let honorMeldCount = 0;
  let pongCount = 0;
  const exposedMeldCount = opponent.melds.filter((meld) => meld.open !== false).length;

  opponent.melds.forEach((meld) => {
    if (meld.type === "pong" || meld.type === "kong") {
      pongCount += 1;
      if (meld.tiles[0] >= 27) honorPongs.push(meld.tiles[0]);
    }
    meld.tiles.forEach((id) => {
      const suit = TILE_TYPES[id].suit;
      if (suit in meldSuitCounts) meldSuitCounts[suit] += 1;
      else honorMeldCount += 1;
    });
  });
  opponent.discards.forEach((id) => {
    const suit = TILE_TYPES[id].suit;
    if (suit in discardSuitCounts) discardSuitCounts[suit] += 1;
  });

  const likelyPatterns = [];
  const dangerousSuits = [];
  const discardedOtherSuitTotal = (suit) =>
    Object.entries(discardSuitCounts)
      .filter(([key]) => key !== suit)
      .reduce((sum, [, count]) => sum + count, 0);

  Object.entries(meldSuitCounts).forEach(([suit, count]) => {
    const confidence = Math.min(94, count * 14 + discardedOtherSuitTotal(suit) * 8 + honorMeldCount * 3);
    if (count >= 3 && discardedOtherSuitTotal(suit) >= 2) {
      likelyPatterns.push({
        id: "mixed-one-suit",
        label: `${SUIT_LABELS[suit]}混一色倾向`,
        confidence,
        suit,
      });
      dangerousSuits.push(suit);
    }
  });

  if (pongCount >= 2) {
    likelyPatterns.push({
      id: "all-pongs",
      label: "碰碰胡倾向",
      confidence: Math.min(90, pongCount * 30 + honorPongs.length * 8),
    });
  }
  if (honorPongs.length > 0) {
    likelyPatterns.push({
      id: "honor-value",
      label: "字牌番型倾向",
      confidence: Math.min(90, 48 + honorPongs.length * 16),
    });
  }
  if (exposedMeldCount >= 3) {
    likelyPatterns.push({
      id: "near-ready-pressure",
      label: "三副露压迫",
      confidence: Math.min(92, exposedMeldCount * 24),
    });
  }

  const highest = likelyPatterns.reduce((max, pattern) => Math.max(max, pattern.confidence), 0);
  const level = riskLevelFromScore(highest);
  return {
    opponentId: opponent.id,
    label: opponent.label,
    riskLevel: level.level,
    riskLabel: level.label,
    likelyPatterns,
    exposedMeldCount,
    dangerousSuits: [...new Set(dangerousSuits)],
    dangerousHonors: honorPongs.length ? ["red", "green", "white", "east", "south", "west", "north"] : [],
    explanation: likelyPatterns.length
      ? `${opponent.label}显示${likelyPatterns.map((pattern) => pattern.label).join("、")}。`
      : `${opponent.label}暂无明显倾向。`,
  };
}

export function analyzeOpponents(tableState = {}) {
  const normalized = normalizeTableState(tableState);
  return normalized.opponents.map((opponent) => analyzeOpponentIntent(opponent, normalized));
}

export function analyzeTileRisk(tileInput, tableState = {}, context = {}) {
  const tileId = normalizeTileId(tileInput);
  const handCounts = context.handCounts ?? createEmptyCounts();
  const normalized = normalizeTableState(tableState);
  const visible = buildVisibleTileCounts({ hand: handCounts, tableState: normalized });
  const tableOnly = buildVisibleTileCounts({ hand: createEmptyCounts(), tableState: normalized });
  const intents = context.opponentIntents ?? analyzeOpponents(normalized);
  const tile = TILE_TYPES[tileId];
  const tags = [];
  const reasons = [];
  let score = 38;

  const visibleCount = visible.counts[tileId] ?? 0;
  const tableSeen = tableOnly.counts[tileId] ?? 0;
  const ownDiscardSeen = normalized.myDiscards.includes(tileId);
  const opponentDiscardPlayers = normalized.opponents.filter((opponent) =>
    opponent.discards.includes(tileId),
  ).length;

  if (visibleCount >= 4) {
    score = 4;
    tags.push("四见");
    reasons.push(`${tileLabel(tileId)}已经可见 4 张。`);
  } else if (visibleCount >= 3) {
    score -= 24;
    tags.push("熟张");
    reasons.push(`${tileLabel(tileId)}已经可见 ${visibleCount} 张。`);
  } else if (visibleCount >= 2) {
    score -= 10;
    tags.push("半熟张");
  }
  if (ownDiscardSeen) {
    score -= 20;
    tags.push("现物");
    reasons.push("你自己已经打过这张牌。");
  }
  if (opponentDiscardPlayers >= 2) {
    score -= 16;
    tags.push("多家通过");
  } else if (opponentDiscardPlayers === 1) {
    score -= 7;
    tags.push("有人打过");
  }
  if (tableSeen === 0) {
    score += 10;
    tags.push("生张");
  }

  if (!tile.isHonor) {
    const rank = tile.rank;
    if (rank >= 3 && rank <= 7 && tableSeen === 0) {
      score += 20;
      tags.push("中张");
      reasons.push(`${tileLabel(tileId)}是完全未见的 3-7 中张。`);
    } else if (rank === 1 || rank === 9) {
      score -= 6;
      tags.push("幺九");
    } else if (rank === 2 || rank === 8) {
      score -= 2;
      tags.push("边张");
    }
    intents.forEach((intent) => {
      if (intent.dangerousSuits.includes(tile.suit) && tableSeen <= 1) {
        score += 18;
        tags.push(`${intent.label}${SUIT_LABELS[tile.suit]}倾向`);
        reasons.push(`${intent.label}可能保留${SUIT_LABELS[tile.suit]}。`);
      }
      if ((intent.exposedMeldCount ?? 0) >= 3 && tableSeen === 0 && rank >= 3 && rank <= 7) {
        score += 10;
        tags.push(`${intent.label}三副露压迫`);
        reasons.push(`${intent.label}已有三组以上副露，生张中张压力升高。`);
      }
    });
  } else {
    if (visibleCount >= 2) {
      score -= 18;
      tags.push("字牌熟张");
    } else if (intents.some((intent) => intent.dangerousHonors.length > 0) && tableSeen === 0) {
      score += 20;
      tags.push("生字牌");
      reasons.push("有人碰或杠过字牌，未见字牌危险度升高。");
    } else if (tableSeen === 0) {
      score += 8;
      tags.push("未见字牌");
    }
    if (intents.some((intent) => (intent.exposedMeldCount ?? 0) >= 3) && tableSeen === 0) {
      score += 8;
      tags.push("副露压迫");
    }
  }

  if (isTerminalOrHonor(tileId) && visibleCount >= 2) score -= 5;

  const riskScore = clamp(Math.round(score), 0, 100);
  const level = riskLevelFromScore(riskScore);
  return {
    tileId,
    tile: tileShort(tileId),
    label: tileLabel(tileId),
    riskScore,
    riskLevel: level.level,
    riskLabel: level.label,
    tags: [...new Set(tags.length ? tags : [level.label])],
    explanation: reasons.length
      ? `${reasons.join(" ")}综合危险度为${level.label}。`
      : `${tileLabel(tileId)}当前没有明显额外危险信号，综合危险度为${level.label}。`,
  };
}

export function analyzeDefenseForCandidates(candidates, tableState = {}, context = {}) {
  const intents = analyzeOpponents(tableState);
  return candidates.map((candidate) => {
    const risk = analyzeTileRisk(candidate.discardId, tableState, { ...context, opponentIntents: intents });
    return {
      ...candidate,
      riskScore: risk.riskScore,
      riskLevel: risk.riskLevel,
      riskLabel: risk.riskLabel,
      riskTags: risk.tags,
      riskExplanation: risk.explanation,
      defenseScore: Math.max(0, 100 - risk.riskScore),
    };
  });
}

function normalizeSingleOpponent(opponent = {}) {
  const seat = OPPONENT_SEATS.find((item) => item.id === opponent.id) ?? {
    id: opponent.id ?? "unknown",
    label: opponent.label ?? "对手",
  };
  const state = normalizeTableState({
    opponents: [{ ...seat, discards: opponent.discards ?? [], melds: opponent.melds ?? [] }],
  });
  return state.opponents.find((item) => item.id === seat.id) ?? state.opponents[0];
}

function riskLevelFromScore(score) {
  return RISK_LEVELS.find((item) => score <= item.max) ?? RISK_LEVELS[RISK_LEVELS.length - 1];
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
