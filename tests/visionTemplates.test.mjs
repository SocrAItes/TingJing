import assert from "node:assert/strict";
import {
  VISION_TEMPLATE_LIMIT,
  clearVisionTemplates,
  createMemoryStorage,
  createTemplateFromCorrectedSlot,
  createVisionTemplate,
  deleteVisionTemplate,
  deserializeVisionTemplates,
  exportVisionTemplates,
  getVisionTemplateStats,
  importVisionTemplates,
  loadVisionTemplates,
  saveVisionTemplate,
  serializeVisionTemplates,
  validateVisionTemplate,
} from "../src/mahjong/visionTemplates.mjs";

const fingerprint = Array.from({ length: 16 }, (_, index) => index / 16);
const template = createVisionTemplate({
  id: "tpl-1",
  tile: "1m",
  fingerprint,
  note: "unit",
});

assert.equal(template.schemaVersion, 1);
assert.equal(template.tile, "1m");
assert.ok(template.label.length > 0);
assert.equal(validateVisionTemplate(template).isValid, true, "valid template should pass");

assert.equal(validateVisionTemplate({ ...template, tile: "bad" }).isValid, false, "invalid tile should fail");
assert.equal(validateVisionTemplate({ ...template, fingerprint: [] }).isValid, false, "missing fingerprint should fail");
assert.equal(validateVisionTemplate({ ...template, schemaVersion: undefined }).isValid, false, "missing schema should fail");
assert.ok(validateVisionTemplate({ ...template, fingerprint: Array.from({ length: 500 }, () => 0.1) }).warnings.length > 0);
assert.equal(validateVisionTemplate({ ...template, fingerprint: Array.from({ length: 1200 }, () => 0.1) }).isValid, false);

const otherTemplate = createVisionTemplate({
  id: "tpl-1m-second",
  tile: "1m",
  fingerprint: fingerprint.map((value) => value + 0.01),
});
assert.equal(validateVisionTemplate(otherTemplate).isValid, true, "same tile can have multiple templates");

const fromSlot = createTemplateFromCorrectedSlot({
  imageInput: { imageMeta: { width: 900, height: 260 } },
  slot: { id: "slot-1", tile: "2m" },
  fingerprint,
});
assert.equal(fromSlot.tile, "2m");

const storage = createMemoryStorage();
assert.equal(saveVisionTemplate(template, { storage }).ok, true);
assert.equal(loadVisionTemplates({ storage }).length, 1);
assert.equal(saveVisionTemplate(otherTemplate, { storage }).ok, true);
assert.equal(loadVisionTemplates({ storage }).length, 2);
assert.deepEqual(getVisionTemplateStats(loadVisionTemplates({ storage })), {
  templateCount: 2,
  tileCoverageCount: 1,
});
assert.equal(deleteVisionTemplate("tpl-1", { storage }).ok, true);
assert.equal(loadVisionTemplates({ storage }).length, 1);
assert.equal(clearVisionTemplates({ storage }).ok, true);
assert.equal(loadVisionTemplates({ storage }).length, 0);

for (let index = 0; index < VISION_TEMPLATE_LIMIT + 10; index += 1) {
  saveVisionTemplate(
    createVisionTemplate({
      id: `tpl-limit-${index}`,
      createdAt: new Date(2026, 0, index + 1).toISOString(),
      tile: index % 2 === 0 ? "1m" : "2m",
      fingerprint,
    }),
    { storage },
  );
}
assert.equal(loadVisionTemplates({ storage }).length, VISION_TEMPLATE_LIMIT, "storage should keep latest 300");

const broken = createMemoryStorage({ "tingjing.visionTemplates.v1": "{bad" });
assert.deepEqual(loadVisionTemplates({ storage: broken }), [], "broken localStorage JSON should not crash");

const exported = exportVisionTemplates({ storage });
assert.ok(exported.includes("TingJing"));
const parsed = deserializeVisionTemplates(exported);
assert.equal(parsed.ok, true);
assert.equal(parsed.templates.length, VISION_TEMPLATE_LIMIT);

const importStorage = createMemoryStorage();
const importResult = importVisionTemplates(serializeVisionTemplates({ templates: [template, { ...template, id: "bad", tile: "bad" }] }), {
  storage: importStorage,
});
assert.equal(importResult.imported, 1);
assert.ok(importResult.errors.length > 0, "invalid imported template should report errors");
assert.equal(importVisionTemplates(serializeVisionTemplates({ templates: [template] }), { storage: importStorage }).skipped, 1);
assert.equal(deserializeVisionTemplates("{bad").ok, false);

console.log("vision template tests passed");
