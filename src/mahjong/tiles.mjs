export const SUITS = {
  WAN: "wan",
  TONG: "tong",
  SUO: "suo",
  WIND: "wind",
  DRAGON: "dragon",
};

const NUMBERED_SUITS = [
  { suit: SUITS.WAN, suffix: "万", short: "m" },
  { suit: SUITS.TONG, suffix: "筒", short: "p" },
  { suit: SUITS.SUO, suffix: "索", short: "s" },
];

const HONORS = [
  { suit: SUITS.WIND, rank: "east", label: "东", short: "E" },
  { suit: SUITS.WIND, rank: "south", label: "南", short: "S" },
  { suit: SUITS.WIND, rank: "west", label: "西", short: "W" },
  { suit: SUITS.WIND, rank: "north", label: "北", short: "N" },
  { suit: SUITS.DRAGON, rank: "red", label: "中", short: "C" },
  { suit: SUITS.DRAGON, rank: "green", label: "发", short: "F" },
  { suit: SUITS.DRAGON, rank: "white", label: "白", short: "P" },
];

export const TILE_TYPES = [
  ...NUMBERED_SUITS.flatMap(({ suit, suffix, short }, suitIndex) =>
    Array.from({ length: 9 }, (_, rankIndex) => {
      const rank = rankIndex + 1;
      return {
        id: suitIndex * 9 + rankIndex,
        suit,
        rank,
        label: `${rank}${suffix}`,
        short: `${rank}${short}`,
        isHonor: false,
      };
    }),
  ),
  ...HONORS.map((tile, index) => ({
    id: 27 + index,
    ...tile,
    isHonor: true,
  })),
];

export function createEmptyCounts() {
  return Array(34).fill(0);
}

export function cloneCounts(counts) {
  return counts.slice(0, 34);
}

export function countsFromIds(tileIds) {
  const counts = createEmptyCounts();
  tileIds.forEach((id) => {
    assertTileId(id);
    counts[id] += 1;
  });
  return counts;
}

export function expandCounts(counts) {
  const tileIds = [];
  counts.forEach((count, id) => {
    for (let index = 0; index < count; index += 1) {
      tileIds.push(id);
    }
  });
  return tileIds;
}

export function countTiles(counts) {
  return counts.reduce((sum, count) => sum + count, 0);
}

export function sortTileIds(tileIds) {
  return [...tileIds].sort((left, right) => left - right);
}

export function tileLabel(id) {
  assertTileId(id);
  return TILE_TYPES[id].label;
}

export function tileShort(id) {
  assertTileId(id);
  return TILE_TYPES[id].short;
}

export function tileIdFromShort(short) {
  const normalized = String(short).trim();
  const tile = TILE_TYPES.find(
    (item) =>
      item.short.toLowerCase() === normalized.toLowerCase() ||
      item.label === normalized ||
      String(item.rank).toLowerCase() === normalized.toLowerCase() ||
      String(item.id) === normalized,
  );
  if (!tile) {
    throw new RangeError(`Invalid tile: ${short}`);
  }
  return tile.id;
}

export function isSuited(id) {
  assertTileId(id);
  return id < 27;
}

export function isTerminalOrHonor(id) {
  assertTileId(id);
  return id >= 27 || id % 9 === 0 || id % 9 === 8;
}

export function canStartSequence(id) {
  return isSuited(id) && id % 9 <= 6;
}

export function addTile(counts, id) {
  assertTileId(id);
  const next = cloneCounts(counts);
  next[id] += 1;
  return next;
}

export function removeTile(counts, id) {
  assertTileId(id);
  const next = cloneCounts(counts);
  if (next[id] > 0) {
    next[id] -= 1;
  }
  return next;
}

export function assertTileId(id) {
  if (!Number.isInteger(id) || id < 0 || id >= 34) {
    throw new RangeError(`Invalid tile id: ${id}`);
  }
}
