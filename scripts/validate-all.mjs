import { execFileSync, execSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

const testFiles = [
  "tests/mahjongEngine.test.mjs",
  "tests/strategy.test.mjs",
  "tests/rules.test.mjs",
  "tests/shantenMelds.test.mjs",
  "tests/melds.test.mjs",
  "tests/tableDefense.test.mjs",
  "tests/simulation.test.mjs",
  "tests/reviewTraining.test.mjs",
  "tests/performanceWorker.test.mjs",
  "tests/rulePacks.test.mjs",
  "tests/productMode.test.mjs",
  "tests/imageInput.test.mjs",
  "tests/visionTemplates.test.mjs",
  "tests/imageRecognition.test.mjs",
  "tests/cameraCapture.test.mjs",
  "tests/sessionReplay.test.mjs",
  "tests/pwaDataCenter.test.mjs",
  "tests/releaseAudit.test.mjs",
  "research/mcr/test_hand_input.mjs",
];

const sourceFiles = [
  "src/app.mjs",
  "src/mahjong/engine.mjs",
  "src/mahjong/strategy.mjs",
  "src/mahjong/rules.mjs",
  "src/mahjong/patterns.mjs",
  "src/mahjong/scoring.mjs",
  "src/mahjong/tiles.mjs",
  "src/mahjong/table.mjs",
  "src/mahjong/defense.mjs",
  "src/mahjong/melds.mjs",
  "src/mahjong/shanten.mjs",
  "src/mahjong/ukeire.mjs",
  "src/mahjong/random.mjs",
  "src/mahjong/simulation.mjs",
  "src/mahjong/simulationAsync.mjs",
  "src/mahjong/simulationWorker.mjs",
  "src/mahjong/ev.mjs",
  "src/mahjong/review.mjs",
  "src/mahjong/training.mjs",
  "src/mahjong/storage.mjs",
  "src/mahjong/cache.mjs",
  "src/mahjong/rulePacks.mjs",
  "src/mahjong/productMode.mjs",
  "src/mahjong/exampleScenarios.mjs",
  "src/mahjong/imageInput.mjs",
  "src/mahjong/tileCorrection.mjs",
  "src/mahjong/visionTemplates.mjs",
  "src/mahjong/imageRecognition.mjs",
  "src/mahjong/imageCanvasAdapter.mjs",
  "src/mahjong/cameraCapture.mjs",
  "src/mahjong/captureSession.mjs",
  "src/mahjong/sessionLog.mjs",
  "src/mahjong/sessionReplay.mjs",
  "src/mahjong/sessionStats.mjs",
  "src/mahjong/pwa.mjs",
  "src/mahjong/dataCenter.mjs",
  "src/mahjong/version.mjs",
  "src/mahjong/releaseAudit.mjs",
  "scripts/serve-static.mjs",
  "scripts/release-audit.mjs",
  "scripts/build-static-release.mjs",
  "research/mcr/play.mjs",
  "research/mcr/tile_art.mjs",
  "research/mcr/hand_input.mjs",
  "sw.js",
];

const projectFiles = [
  "manifest.webmanifest",
];

let passed = 0;
let failed = 0;
let skipped = 0;
const startTime = Date.now();

function run(label, command) {
  try {
    const options = { cwd: root, stdio: "pipe", timeout: 120000 };
    if (Array.isArray(command)) {
      execFileSync(command[0], command.slice(1), options);
    } else {
      execSync(command, options);
    }
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (err) {
    failed += 1;
    const output = err.stderr?.toString() || err.stdout?.toString() || err.message;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${output.split("\n").slice(0, 5).join("\n        ")}`);
  }
}

function skip(label) {
  skipped += 1;
  console.log(`  SKIP  ${label}`);
}

console.log("=== TingJing Validation ===\n");

console.log("Tests:");
for (const file of testFiles) {
  if (!existsSync(resolve(root, file))) {
    skip(`${file} (not found)`);
  } else {
    run(file, `node "${file}"`);
  }
}

console.log("\nMCR reference checks:");
if (process.env.TINGJING_MCR_PYTHON) {
  run("MCR native scoring regression", [
    process.env.TINGJING_MCR_PYTHON,
    "-m", "unittest", "discover", "-s", "research/mcr", "-p", "test_*.py",
  ]);
} else {
  skip("MCR native scoring (set TINGJING_MCR_PYTHON to enable)");
}

console.log("\nSyntax checks:");
for (const file of sourceFiles) {
  if (!existsSync(resolve(root, file))) {
    skip(`${file} (not found)`);
  } else {
    run(`${file}`, `node --check "${file}"`);
  }
}

console.log("\nProject files:");
for (const file of projectFiles) {
  if (existsSync(resolve(root, file))) {
    passed += 1;
    console.log(`  PASS  ${file} exists`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${file} (not found)`);
  }
}

if (existsSync(resolve(root, "package.json"))) {
  passed += 1;
  console.log("  PASS  package.json exists");
} else {
  skipped += 1;
  console.log("  SKIP  package.json (no build system)");
}

const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
console.log(`\n=== Results: ${passed} passed, ${failed} failed, ${skipped} skipped (${elapsed}s) ===`);

if (failed > 0) {
  process.exit(1);
}
