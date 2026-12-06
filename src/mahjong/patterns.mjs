import {
  TILE_TYPES,
  canStartSequence,
  cloneCounts,
  countTiles,
  isTerminalOrHonor,
  tileLabel,
  tileShort,
} from "./tiles.mjs";
import { normalizeRuleConfig } from "./rules.mjs";
import { normalizeMelds } from "./melds.mjs";

export const THIRTEEN_ORPHAN_IDS = Object.freeze([
  0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33,
]);

export function decomposeStandardWin(counts, melds = []) {
  const normalizedMelds = normalizeMelds(melds);
  const neededConcealedMelds = 4 - normalizedMelds.length;
  if (neededConcealedMelds < 0 || countTiles(counts) !== neededConcealedMelds * 3 + 2) {
    return {
      isMatch: false,
      type: "standard",
      decompositions: [],
      best: null,
      melds: normalizedMelds,
    };
  }

  const decompositions = [];
  for (let pairId = 0; pairId < 34; pairId += 1) {
    if (counts[pairId] < 2) {
      continue;
    }
    const rest = cloneCounts(counts);
    rest[pairId] -= 2;
    collectMelds(rest, [], pairId, decompositions, neededConcealedMelds);
  }
  const withMelds = decompositions.map((decomposition) => ({
    ...decomposition,
    concealedMelds: decomposition.melds,
    melds: [...normalizedMelds, ...decomposition.melds],
  }));

  return {
    isMatch: withMelds.length > 0,
    type: "standard",
    decompositions: withMelds,
    best: withMelds[0] ?? null,
    melds: normalizedMelds,
  };
}

export function isSevenPairs(counts, ruleConfig = {}, melds = []) {
  const rules = normalizeRuleConfig(ruleConfig);
  if (!rules.allowSevenPairs || normalizeMelds(melds).length > 0 || countTiles(counts) !== 14) {
    return {
      isMatch: false,
      type: "sevenPairs",
      pairs: [],
      fan: rules.fanValues.sevenPairs,
    };
  }

  const pairs = [];
  for (let id = 0; id < 34; id += 1) {
    const count = counts[id];
    if (count === 0) {
      continue;
    }
    if (count === 2) {
      pairs.push(id);
    } else if (count === 4 && rules.sevenPairsAllowsQuadAsTwoPairs) {
      pairs.push(id, id);
    } else {
      return {
        isMatch: false,
        type: "sevenPairs",
        pairs: [],
        fan: rules.fanValues.sevenPairs,
      };
    }
  }

  return {
    isMatch: pairs.length === 7,
    type: "sevenPairs",
    pairs,
    pairLabels: pairs.map(tileLabel),
    fan: rules.fanValues.sevenPairs,
  };
}

export function isThirteenOrphans(counts, ruleConfig = {}, melds = []) {
  const rules = normalizeRuleConfig(ruleConfig);
  if (!rules.allowThirteenOrphans || normalizeMelds(melds).length > 0 || countTiles(counts) !== 14) {
    return {
      isMatch: false,
      type: "thirteenOrphans",
      pairTile: null,
      fan: rules.fanValues.thirteenOrphans,
    };
  }

  let pairTile = null;
  for (let id = 0; id < 34; id += 1) {
    const count = counts[id];
    const required = THIRTEEN_ORPHAN_IDS.includes(id);
    if (!required && count > 0) {
      return {
        isMatch: false,
        type: "thirteenOrphans",
        pairTile: null,
        fan: rules.fanValues.thirteenOrphans,
      };
    }
    if (required) {
      if (count === 0 || count > 2) {
        return {
          isMatch: false,
          type: "thirteenOrphans",
          pairTile: null,
          fan: rules.fanValues.thirteenOrphans,
        };
      }
      if (count === 2) {
        if (pairTile !== null) {
          return {
            isMatch: false,
            type: "thirteenOrphans",
            pairTile: null,
            fan: rules.fanValues.thirteenOrphans,
          };
        }
        pairTile = id;
      }
    }
  }

  return {
    isMatch: pairTile !== null,
    type: "thirteenOrphans",
    pairTile,
    pairLabel: pairTile === null ? null : tileLabel(pairTile),
    fan: rules.fanValues.thirteenOrphans,
  };
}

export function getSuitProfile(counts) {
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

  return {
    suitCounts,
    honorCount,
    suitedKinds,
    suitedTotal,
    dominantSuitCount,
    dominantSuitRatio: suitedTotal ? dominantSuitCount / suitedTotal : 0,
    isMixedOneSuit: suitedKinds === 1 && honorCount > 0,
    isPureOneSuit: suitedKinds === 1 && honorCount === 0,
  };
}

export function describeStandardDecomposition(decomposition) {
  if (!decomposition) {
    return null;
  }
  return {
    type: "standard",
    pair: [decomposition.pairId, decomposition.pairId],
    pairLabel: tileLabel(decomposition.pairId),
    melds: decomposition.melds.map((meld) => ({
      ...meld,
      labels: meld.tiles.map(tileLabel),
      shorts: meld.tiles.map(tileShort),
    })),
    isAllChows: decomposition.melds.every((meld) => meld.type === "chow"),
    isAllPongs: decomposition.melds.every((meld) => meld.type === "pong" || meld.type === "kong"),
    hasHonorPong: decomposition.melds.some(
      (meld) => meld.type === "pong" && meld.tiles[0] >= 27,
    ),
  };
}

export function hasTerminalOrHonorSpread(counts) {
  return counts.some((count, id) => count > 0 && isTerminalOrHonor(id));
}

function collectMelds(counts, melds, pairId, decompositions, neededMelds) {
  const first = counts.findIndex((count) => count > 0);
  if (first === -1) {
    if (melds.length === neededMelds) {
      decompositions.push({
        pairId,
        pair: [pairId, pairId],
        melds,
      });
    }
    return;
  }
  if (melds.length >= neededMelds) {
    return;
  }

  if (counts[first] >= 3) {
    counts[first] -= 3;
    collectMelds(
      counts,
      [...melds, { type: "pong", tiles: [first, first, first] }],
      pairId,
      decompositions,
      neededMelds,
    );
    counts[first] += 3;
  }

  if (canStartSequence(first) && counts[first + 1] > 0 && counts[first + 2] > 0) {
    counts[first] -= 1;
    counts[first + 1] -= 1;
    counts[first + 2] -= 1;
    collectMelds(
      counts,
      [...melds, { type: "chow", tiles: [first, first + 1, first + 2] }],
      pairId,
      decompositions,
      neededMelds,
    );
    counts[first] += 1;
    counts[first + 1] += 1;
    counts[first + 2] += 1;
  }
}
