import { DEFAULT_RULE_PACK_ID, getRulePackById } from "./rulePacks.mjs";
import { normalizeTableState } from "./table.mjs";
import { countsFromIds, tileIdFromShort } from "./tiles.mjs";

const EXAMPLE_SCENARIOS = [
  {
    id: "quick-win-basic",
    label: "鸡糊快攻：先听牌",
    description: "搭子已经成形，适合先看平衡和快攻推荐。",
    rulePackId: DEFAULT_RULE_PACK_ID,
    concealedHand: ["1m", "2m", "3m", "1p", "2p", "3p", "1s", "2s", "3s", "4m", "5m", "5p", "6p", "E"],
    tableState: {},
    selectedMode: "quickWin",
  },
  {
    id: "one-fan-chicken-illegal",
    label: "1 Fan 门槛：鸡糊不合法",
    description: "同一副普通胡在 1 Fan 规则下不能直接当 0 Fan 鸡糊。",
    rulePackId: "guangdong-chicken-pinghu-one-fan-beta",
    concealedHand: ["1m", "1m", "1m", "1p", "2p", "3p", "1s", "2s", "3s", "4s", "5s", "6s", "8m", "8m"],
    tableState: {},
    selectedMode: "balanced",
  },
  {
    id: "mixed-one-suit-pivot",
    label: "做混一色：保留筒子",
    description: "筒子密度高且带字牌，适合观察做混一色的代价。",
    rulePackId: DEFAULT_RULE_PACK_ID,
    concealedHand: ["1p", "2p", "3p", "4p", "5p", "6p", "7p", "8p", "9p", "E", "E", "C", "C", "5m"],
    tableState: {},
    selectedMode: "bigHand",
  },
  {
    id: "defense-danger-tong",
    label: "防守：下家筒子压迫",
    description: "下家碰筒子且弃出大量万索，筒子中张风险会升高。",
    rulePackId: DEFAULT_RULE_PACK_ID,
    concealedHand: ["2m", "3m", "4m", "5p", "6p", "7p", "2s", "3s", "4s", "8m", "8m", "F", "F", "9s"],
    tableState: {
      opponents: [
        { id: "left", discards: ["1m", "9s", "N"], melds: [] },
        { id: "opposite", discards: ["2m", "8s", "P"], melds: [] },
        {
          id: "right",
          discards: ["3m", "4m", "6s", "7s", "8s"],
          melds: [{ owner: "right", type: "pong", tiles: ["7p", "7p", "7p"], open: true }],
        },
      ],
    },
    selectedMode: "defense",
  },
  {
    id: "melded-single-wait",
    label: "副露单吊：四副露听将",
    description: "已经有四组固定面子，只剩单吊将牌听口。",
    rulePackId: DEFAULT_RULE_PACK_ID,
    concealedHand: ["5p"],
    tableState: {
      melds: [
        { owner: "self", type: "chow", tiles: ["1m", "2m", "3m"], open: true },
        { owner: "self", type: "chow", tiles: ["4m", "5m", "6m"], open: true },
        { owner: "self", type: "pong", tiles: ["1p", "1p", "1p"], open: true },
        { owner: "self", type: "pong", tiles: ["E", "E", "E"], open: true },
      ],
    },
    selectedMode: "balanced",
  },
];

export function getExampleScenarios() {
  return clonePlain(EXAMPLE_SCENARIOS);
}

export function getExampleScenarioById(id) {
  return clonePlain(EXAMPLE_SCENARIOS.find((scenario) => scenario.id === id) ?? null);
}

export function materializeExampleScenario(scenarioInput) {
  const scenario = typeof scenarioInput === "string" ? getExampleScenarioById(scenarioInput) : scenarioInput;
  if (!scenario) throw new RangeError("Example scenario not found.");
  return {
    ...clonePlain(scenario),
    concealedHand: scenario.concealedHand.map(normalizeTile),
    concealedCounts: countsFromIds(scenario.concealedHand.map(normalizeTile)),
    tableState: normalizeTableState(scenario.tableState ?? {}),
  };
}

export function validateExampleScenario(scenarioInput) {
  const errors = [];
  let scenario;
  try {
    scenario = materializeExampleScenario(scenarioInput);
  } catch (error) {
    return { isValid: false, errors: [error.message], scenario: null };
  }

  if (!scenario.id) errors.push("示例 id 必须存在。");
  if (!scenario.label) errors.push("示例名称必须存在。");
  if (!getRulePackById(scenario.rulePackId)) errors.push(`示例规则包不存在：${scenario.rulePackId}`);

  scenario.concealedCounts.forEach((count, id) => {
    if (count > 4) errors.push(`示例暗手第 ${id} 种牌超过 4 张。`);
  });

  return {
    isValid: errors.length === 0,
    errors,
    scenario,
  };
}

function normalizeTile(tile) {
  return Number.isInteger(tile) ? tile : tileIdFromShort(tile);
}

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}
