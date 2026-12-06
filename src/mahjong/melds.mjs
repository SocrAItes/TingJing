import {
  TILE_TYPES,
  assertTileId,
  cloneCounts,
  countTiles,
  createEmptyCounts,
  isSuited,
  tileIdFromShort,
  tileLabel,
} from "./tiles.mjs";

export const MELD_OWNERS = Object.freeze(["self", "left", "opposite", "right"]);
export const MELD_TYPES = Object.freeze(["chow", "pong", "kong"]);
export const KONG_TYPES = Object.freeze(["melded", "concealed", "added"]);
export const PLAYER_REFS = Object.freeze(["left", "opposite", "right"]);

export function normalizeTileIdForMeld(tile) {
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

export function normalizeMeld(meld = {}, defaults = {}) {
  const type = meld.type ?? defaults.type ?? "pong";
  const kongType = type === "kong" ? (meld.kongType ?? defaults.kongType ?? "melded") : null;
  return {
    id: meld.id ?? defaults.id ?? `meld-${Math.random().toString(36).slice(2, 10)}`,
    owner: meld.owner ?? defaults.owner ?? "self",
    type,
    tiles: (meld.tiles ?? []).map(normalizeTileIdForMeld),
    open: typeof meld.open === "boolean" ? meld.open : kongType !== "concealed",
    kongType,
    fromPlayer: meld.fromPlayer ?? defaults.fromPlayer ?? null,
    createdAtTurn: meld.createdAtTurn ?? null,
  };
}

export function normalizeMelds(melds = [], defaults = {}) {
  return (melds ?? []).map((meld, index) =>
    normalizeMeld(meld, { ...defaults, id: meld.id ?? `${defaults.owner ?? "self"}-meld-${index + 1}` }),
  );
}

export function validateMeld(meldInput = {}) {
  const errors = [];
  let meld;

  try {
    meld = normalizeMeld(meldInput);
  } catch (error) {
    return { isValid: false, errors: [error.message], warnings: [], meld: null };
  }

  if (!MELD_OWNERS.includes(meld.owner)) {
    errors.push("副露 owner 不合法。");
  }
  if (!MELD_TYPES.includes(meld.type)) {
    errors.push("副露类型不合法。");
  }
  if (meld.fromPlayer !== null && !PLAYER_REFS.includes(meld.fromPlayer)) {
    errors.push("副露 fromPlayer 不合法。");
  }
  if (meld.type !== "kong" && meld.kongType !== null) {
    errors.push("非杠副露不能设置 kongType。");
  }
  if (meld.type === "kong" && !KONG_TYPES.includes(meld.kongType)) {
    errors.push("杠牌 kongType 不合法。");
  }
  if (meld.type === "kong" && meld.kongType === "concealed" && meld.open) {
    errors.push("暗杠 open 必须为 false。");
  }
  if (meld.type === "kong" && ["melded", "added"].includes(meld.kongType) && !meld.open) {
    errors.push("明杠或加杠 open 必须为 true。");
  }
  if ((meld.type === "chow" || meld.type === "pong") && !meld.open) {
    errors.push("吃碰必须为 open=true。");
  }

  errors.push(...validateMeldShape(meld));
  return { isValid: errors.length === 0, errors, warnings: [], meld };
}

export function validateMelds(melds = []) {
  const normalized = [];
  const errors = [];
  for (const meldInput of melds) {
    const result = validateMeld(meldInput);
    if (result.meld) normalized.push(result.meld);
    errors.push(...result.errors);
  }
  return {
    isValid: errors.length === 0,
    errors,
    warnings: [],
    melds: normalized,
  };
}

export function isConcealedHand({ melds = [] } = {}) {
  const normalized = normalizeMelds(melds);
  const opened = normalized.filter((meld) => isOpenMeldForConcealedCheck(meld));
  const concealedKongCount = normalized.filter(
    (meld) => meld.type === "kong" && meld.kongType === "concealed",
  ).length;
  return {
    isConcealed: opened.length === 0,
    openedMeldCount: opened.length,
    concealedKongCount,
    reason:
      opened.length === 0
        ? "没有吃、碰、明杠或加杠，门清成立。"
        : "已有吃 / 碰 / 明杠 / 加杠，门清不成立。",
  };
}

export function getSelfMelds(tableStateOrContext = {}) {
  const own = tableStateOrContext.melds ?? tableStateOrContext.selfMelds ?? [];
  return normalizeMelds(own, { owner: "self" }).filter((meld) => meld.owner === "self");
}

export function getOpponentMelds(tableState = {}) {
  return (tableState.opponents ?? []).flatMap((opponent) =>
    normalizeMelds(opponent.melds ?? [], { owner: opponent.id }),
  );
}

export function getWinningConcealedTileCount(melds = []) {
  return Math.max(0, 4 - normalizeMelds(melds).length) * 3 + 2;
}

export function getReadyConcealedTileCount(melds = []) {
  return getWinningConcealedTileCount(melds) - 1;
}

export function validateConcealedCountForWin(counts, melds = []) {
  const total = countTiles(counts);
  const meldCount = normalizeMelds(melds).length;
  const expected = getWinningConcealedTileCount(melds);
  const errors = [];
  if (meldCount > 4) {
    errors.push("已有副露超过 4 组，无法组成标准胡。");
  }
  if (total !== expected) {
    errors.push(`当前暗手 ${total} 张，与 ${meldCount} 组副露需要的 ${expected} 张暗手不匹配。`);
  }
  return {
    isValid: errors.length === 0,
    errors,
    expected,
    actual: total,
    meldCount,
  };
}

export function meldsToCounts(melds = []) {
  const counts = createEmptyCounts();
  normalizeMelds(melds).forEach((meld) => {
    meld.tiles.forEach((id) => {
      counts[id] += 1;
    });
  });
  return counts;
}

export function combineCountsWithMelds(counts, melds = []) {
  const combined = cloneCounts(counts);
  meldsToCounts(melds).forEach((count, id) => {
    combined[id] += count;
  });
  return combined;
}

export function meldTypeLabel(meld) {
  if (meld.type === "chow") return "吃";
  if (meld.type === "pong") return "碰";
  if (meld.kongType === "concealed") return "暗杠";
  if (meld.kongType === "added") return "加杠";
  return "明杠";
}

export function formatMeld(meldInput) {
  const meld = normalizeMeld(meldInput);
  return `${meldTypeLabel(meld)} ${meld.tiles.map(tileLabel).join("-")}`;
}

function validateMeldShape(meld) {
  const errors = [];
  const tiles = meld.tiles;
  if (meld.type === "chow") {
    if (tiles.length !== 3) {
      errors.push("吃牌必须正好 3 张。");
    } else if (!tiles.every(isSuited)) {
      errors.push("字牌不能组成顺子。");
    } else {
      const sorted = [...tiles].sort((left, right) => left - right);
      const sameSuit = sorted.every((id) => Math.floor(id / 9) === Math.floor(sorted[0] / 9));
      const consecutive = sorted[1] === sorted[0] + 1 && sorted[2] === sorted[1] + 1;
      if (!sameSuit || !consecutive) {
        errors.push("吃牌必须为同花色连续数字。");
      }
    }
  }
  if (meld.type === "pong" && (tiles.length !== 3 || !tiles.every((id) => id === tiles[0]))) {
    errors.push("碰牌必须由三张相同牌组成。");
  }
  if (meld.type === "kong" && (tiles.length !== 4 || !tiles.every((id) => id === tiles[0]))) {
    errors.push("杠牌必须由四张相同牌组成。");
  }
  return errors;
}

function isOpenMeldForConcealedCheck(meld) {
  if (meld.type === "kong") {
    return meld.kongType !== "concealed";
  }
  return meld.open;
}
