export const DEFAULT_RULE_CONFIG = {
  flowers: false,
  allowChickenHand: true,
  minFan: 0,
  allowSevenPairs: true,
  allowThirteenOrphans: true,
  sevenPairsAllowsQuadAsTwoPairs: true,
  selfDrawAddsFan: false,
  concealedAddsFan: false,
  enableBigHandHints: true,
  fanValues: {
    chickenHand: 0,
    allChows: 1,
    allPongs: 3,
    mixedOneSuit: 3,
    pureOneSuit: 6,
    sevenPairs: 4,
    thirteenOrphans: 13,
    dragonPong: 1,
    seatWindPong: 1,
    roundWindPong: 1,
    concealed: 1,
    selfDraw: 1,
  },
};

export function normalizeRuleConfig(config = {}) {
  const minFan = Number(config.minFan ?? DEFAULT_RULE_CONFIG.minFan);
  return {
    ...DEFAULT_RULE_CONFIG,
    ...config,
    flowers: false,
    minFan: [0, 1, 3].includes(minFan) ? minFan : DEFAULT_RULE_CONFIG.minFan,
    fanValues: {
      ...DEFAULT_RULE_CONFIG.fanValues,
      ...(config.fanValues ?? {}),
    },
  };
}

export function buildLegality({
  isWinning,
  totalFan,
  isChickenHand,
  patterns,
  ruleConfig,
}) {
  const rules = normalizeRuleConfig(ruleConfig);

  if (!isWinning) {
    return {
      isLegalWin: false,
      legalityReason: "当前手牌未成胡牌。",
    };
  }

  if (isChickenHand && !rules.allowChickenHand) {
    return {
      isLegalWin: false,
      legalityReason: "不合法：当前为鸡糊，但规则不允许鸡糊。",
    };
  }

  if (totalFan < rules.minFan) {
    return {
      isLegalWin: false,
      legalityReason: `不合法：当前 ${totalFan} Fan，低于最低 ${rules.minFan} Fan。`,
    };
  }

  if (isChickenHand) {
    return {
      isLegalWin: true,
      legalityReason: `合法：鸡糊允许，最低番数 ${rules.minFan}。`,
    };
  }

  return {
    isLegalWin: true,
    legalityReason: `合法：${patterns.map((pattern) => pattern.label).join("、")}，总番数 ${totalFan}，满足最低 ${rules.minFan} Fan。`,
  };
}
