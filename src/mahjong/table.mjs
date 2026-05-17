import {
  TILE_TYPES,
  assertTileId,
  cloneCounts,
  countTiles,
  createEmptyCounts,
  expandCounts,
  isSuited,
  tileIdFromShort,
  tileLabel,
  tileShort,
} from "./tiles.mjs";

export const OPPONENT_SEATS = Object.freeze([
  { id: "left", label: "上家" },
  { id: "opposite", label: "对家" },
  { id: "right", label: "下家" },
]);

export function createEmptyTableState() {
  return {
    myDiscards: [],
    opponents: OPPONENT_SEATS.map((seat) => ({
      ...seat,
      discards: [],
      melds: [],
    })),
    visibleTiles: [],
    remainingWallCount: null,
  };
}

export function normalizeTileId(tile) {
  if (Number.isInteger(tile)) {
    assertTileId(tile);
    return tile;
  }
  if (typeof tile === "string") {
    return tileIdFromShort(tile);
  }
  if (tile && Number.isInteger(tile.id)) {
    assertTileId(tile.id);
    return tile.id;
  }
  throw new RangeError(`Invalid tile: ${String(tile)}`);
}

export function normalizeTableState(tableState = {}) {
  const byId = new Map((tableState.opponents ?? []).map((opponent) => [opponent.id, opponent]));
  return {
    myDiscards: normalizeTileList(tableState.myDiscards),
    opponents: OPPONENT_SEATS.map((seat) => {
      const source = byId.get(seat.id) ?? {};
      return {
        ...seat,
        discards: normalizeTileList(source.discards),
        melds: normalizeMelds(source.melds, seat.id),
      };
    }),
    visibleTiles: normalizeTileList(tableState.visibleTiles),
    remainingWallCount: Number.isInteger(tableState.remainingWallCount)
      ? tableState.remainingWallCount
      : null,
  };
}

export function buildVisibleTileCounts({ hand = createEmptyCounts(), tableState = {} } = {}) {
  const counts = handToCounts(hand);
  const normalized = normalizeTableState(tableState);

  addTiles(counts, normalized.myDiscards);
  addTiles(counts, normalized.visibleTiles);
  normalized.opponents.forEach((opponent) => {
    addTiles(counts, opponent.discards);
    opponent.melds.forEach((meld) => addTiles(counts, meld.tiles));
  });

  const remainingCounts = counts.map((count) => Math.max(0, 4 - count));
  return {
    counts,
    totalVisible: countTiles(counts),
    remainingCounts,
    remainingByTile: Object.fromEntries(
      TILE_TYPES.map((tile) => [tile.short, remainingCounts[tile.id]]),
    ),
  };
}

export function validateTableState(hand = createEmptyCounts(), tableState = {}) {
  const errors = [];
  let normalized;

  try {
    normalized = normalizeTableState(tableState);
  } catch (error) {
    errors.push(error.message);
    normalized = createEmptyTableState();
  }

  normalized.opponents.forEach((opponent) => {
    opponent.melds.forEach((meld) => {
      errors.push(...validateMeld(meld, opponent.label));
    });
  });

  try {
    const visible = buildVisibleTileCounts({ hand, tableState: normalized });
    visible.counts.forEach((count, id) => {
      if (count > 4) {
        errors.push(`${tileLabel(id)}已经出现 ${count} 张，超过 4 张上限。`);
      }
    });
  } catch (error) {
    errors.push(error.message);
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings: [],
    tableState: normalized,
  };
}

export function estimateRemainingWallCount(hand = createEmptyCounts(), tableState = {}) {
  const visible = buildVisibleTileCounts({ hand, tableState });
  return Math.max(0, 136 - visible.totalVisible);
}

export function handToCounts(hand = createEmptyCounts()) {
  if (Array.isArray(hand) && hand.length === 34 && hand.every((count) => Number.isInteger(count))) {
    return cloneCounts(hand);
  }
  const counts = createEmptyCounts();
  addTiles(counts, Array.isArray(hand) ? hand.map(normalizeTileId) : []);
  return counts;
}

function normalizeTileList(tiles = []) {
  return (tiles ?? []).map(normalizeTileId);
}

function normalizeMelds(melds = [], defaultFromPlayer = null) {
  return (melds ?? []).map((meld) => ({
    type: meld.type,
    tiles: normalizeTileList(meld.tiles),
    fromPlayer: meld.fromPlayer ?? defaultFromPlayer,
  }));
}

function addTiles(counts, tiles) {
  tiles.forEach((tile) => {
    counts[normalizeTileId(tile)] += 1;
  });
}

function validateMeld(meld, ownerLabel) {
  const errors = [];
  if (!["chow", "pong", "kong"].includes(meld.type)) {
    return [`${ownerLabel}明牌类型不合法。`];
  }

  const tiles = meld.tiles;
  if (meld.type === "chow") {
    if (tiles.length !== 3) {
      errors.push(`${ownerLabel}顺子必须正好 3 张。`);
    } else if (!tiles.every(isSuited)) {
      errors.push("字牌不能组成顺子。");
    } else {
      const sorted = [...tiles].sort((left, right) => left - right);
      const sameSuit = sorted.every((id) => Math.floor(id / 9) === Math.floor(sorted[0] / 9));
      const consecutive = sorted[1] === sorted[0] + 1 && sorted[2] === sorted[1] + 1;
      if (!sameSuit || !consecutive) {
        errors.push(`${ownerLabel}顺子必须为同花色连续数字。`);
      }
    }
  }

  if (meld.type === "pong" && (tiles.length !== 3 || !tiles.every((id) => id === tiles[0]))) {
    errors.push(`${ownerLabel}碰牌必须是三张相同牌。`);
  }

  if (meld.type === "kong" && (tiles.length !== 4 || !tiles.every((id) => id === tiles[0]))) {
    errors.push(`${ownerLabel}杠牌必须是四张相同牌。`);
  }

  return errors;
}

export function describeTileList(tiles) {
  return expandCounts(handToCounts(tiles)).map(tileLabel).join("、");
}

export function shortTileList(tiles) {
  return expandCounts(handToCounts(tiles)).map(tileShort);
}
