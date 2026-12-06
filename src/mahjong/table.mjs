import {
  TILE_TYPES,
  assertTileId,
  cloneCounts,
  countTiles,
  createEmptyCounts,
  expandCounts,
  tileIdFromShort,
  tileLabel,
  tileShort,
} from "./tiles.mjs";
import {
  formatMeld,
  normalizeMelds,
  validateMelds,
} from "./melds.mjs";

export const OPPONENT_SEATS = Object.freeze([
  { id: "left", label: "上家" },
  { id: "opposite", label: "对家" },
  { id: "right", label: "下家" },
]);

export function createEmptyTableState() {
  return {
    melds: [],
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
    melds: normalizeMelds(tableState.melds ?? tableState.selfMelds ?? [], { owner: "self" }),
    myDiscards: normalizeTileList(tableState.myDiscards),
    opponents: OPPONENT_SEATS.map((seat) => {
      const source = byId.get(seat.id) ?? {};
      return {
        ...seat,
        discards: normalizeTileList(source.discards),
        melds: normalizeMelds(source.melds, { owner: seat.id }),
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
  normalized.melds.forEach((meld) => addTiles(counts, meld.tiles));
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

  const selfMeldValidation = validateMelds(normalized.melds);
  errors.push(...selfMeldValidation.errors);
  normalized.opponents.forEach((opponent) => {
    const result = validateMelds(opponent.melds);
    errors.push(...result.errors.map((error) => `${opponent.label}：${error}`));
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

export function describeTileList(tiles) {
  return expandCounts(handToCounts(tiles)).map(tileLabel).join("、");
}

export function shortTileList(tiles) {
  return expandCounts(handToCounts(tiles)).map(tileShort);
}

export function describeMelds(melds = []) {
  return normalizeMelds(melds).map(formatMeld).join("、");
}

function normalizeTileList(tiles = []) {
  return (tiles ?? []).map(normalizeTileId);
}

function addTiles(counts, tiles) {
  tiles.forEach((tile) => {
    counts[normalizeTileId(tile)] += 1;
  });
}
