import assert from "node:assert/strict";
import {
  DEFAULT_UI_MODE,
  PRODUCT_SECTION_IDS,
  PRODUCT_UI_MODES,
  getCollapsedSectionsForMode,
  getGuideStep,
  getProductModeConfig,
  normalizeUiMode,
} from "../src/mahjong/productMode.mjs";
import {
  getExampleScenarioById,
  getExampleScenarios,
  materializeExampleScenario,
  validateExampleScenario,
} from "../src/mahjong/exampleScenarios.mjs";
import { getRulePackById } from "../src/mahjong/rulePacks.mjs";
import { analyzeStrategy } from "../src/mahjong/strategy.mjs";
import { createMemoryStorage, loadUiPreferences, saveUiPreferences } from "../src/mahjong/storage.mjs";

assert.equal(normalizeUiMode(PRODUCT_UI_MODES.BEGINNER), PRODUCT_UI_MODES.BEGINNER);
assert.equal(normalizeUiMode(PRODUCT_UI_MODES.EXPERT), PRODUCT_UI_MODES.EXPERT);
assert.equal(normalizeUiMode("bad"), DEFAULT_UI_MODE);

const beginner = getProductModeConfig(PRODUCT_UI_MODES.BEGINNER);
const expert = getProductModeConfig(PRODUCT_UI_MODES.EXPERT);
assert.equal(beginner.showExpertMetrics, false, "beginner should hide expert metrics");
assert.equal(expert.showExpertMetrics, true, "expert should show expert metrics");
assert.ok(getCollapsedSectionsForMode(PRODUCT_UI_MODES.BEGINNER).includes(PRODUCT_SECTION_IDS.CANDIDATES));
assert.equal(getCollapsedSectionsForMode(PRODUCT_UI_MODES.EXPERT).length, 0);

assert.equal(getGuideStep({ tileCount: 0 }).id, "empty-hand");
assert.equal(getGuideStep({ tileCount: 12 }).id, "not-enough-tiles");
assert.match(getGuideStep({ tileCount: 12 }).message, /还差/);
assert.equal(getGuideStep({ tileCount: 15 }).id, "too-many-tiles");
assert.equal(getGuideStep({ tileCount: 14 }).id, "ready-to-calculate");
assert.equal(getGuideStep({ tileCount: 14, hasAnalysis: true, hasRecommendation: true }).id, "has-recommendation");
assert.equal(getGuideStep({ tileCount: 13, hasAnalysis: true, hasLegalWaits: true }).id, "tenpai");
assert.equal(getGuideStep({ tileCount: 14, ruleChanged: true }).id, "rules-changed");

const scenarios = getExampleScenarios();
assert.ok(scenarios.length >= 5, "should include at least five scenarios");
assert.equal(new Set(scenarios.map((scenario) => scenario.id)).size, scenarios.length, "scenario ids should be unique");
assert.ok(scenarios.some((scenario) => scenario.rulePackId === "guangdong-chicken-pinghu-one-fan-beta"));
assert.ok(scenarios.some((scenario) => scenario.selectedMode === "defense"));
assert.ok(scenarios.some((scenario) => (scenario.tableState?.melds ?? []).length > 0));

for (const scenario of scenarios) {
  const validation = validateExampleScenario(scenario);
  assert.equal(validation.isValid, true, `${scenario.id} should be valid: ${validation.errors.join(" ")}`);
  assert.ok(getRulePackById(scenario.rulePackId), `${scenario.id} rule pack should exist`);
  const materialized = materializeExampleScenario(scenario);
  const analysis = analyzeStrategy(materialized.concealedCounts, {
    rules: getRulePackById(scenario.rulePackId).config,
    tableState: materialized.tableState,
  });
  assert.equal(analysis.ok, true, `${scenario.id} should produce analyzable state`);
}

assert.ok(getExampleScenarioById("quick-win-basic"));
assert.equal(getExampleScenarioById("missing"), null);

const storage = createMemoryStorage();
assert.equal(saveUiPreferences({ uiMode: PRODUCT_UI_MODES.EXPERT, collapsedSections: ["a", "a", "b"] }, { storage }).ok, true);
assert.deepEqual(loadUiPreferences({ storage }).collapsedSections, ["a", "b"]);
assert.equal(loadUiPreferences({ storage }).uiMode, PRODUCT_UI_MODES.EXPERT);

const brokenStorage = createMemoryStorage({ "tingjing.uiPreferences.v1": "{bad" });
assert.equal(loadUiPreferences({ storage: brokenStorage }).uiMode, DEFAULT_UI_MODE);
assert.equal(saveUiPreferences({ uiMode: "unknown" }, { storage }).preferences.uiMode, DEFAULT_UI_MODE);

console.log("product mode tests passed");
