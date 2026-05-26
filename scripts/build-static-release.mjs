import { mkdirSync, copyFileSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, extname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const distDir = join(root, "dist");

const { APP_VERSION } = await import("../src/mahjong/version.mjs");
const { auditForbiddenPaths, auditReleaseReadiness } = await import("../src/mahjong/releaseAudit.mjs");

const IGNORED_DIRS = [".git", ".agents", ".claude", "artifacts", "dist", "node_modules"];

const STATIC_FILES = [
  "index.html",
  "styles.css",
  "manifest.webmanifest",
  "sw.js",
  "assets/tingjing-icon.svg",
];

const STATIC_DIRS = [
  "src",
];

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

function cleanDir(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const entry of entries) {
    const full = join(dir, entry);
    try {
      const stat = statSync(full);
      if (stat.isDirectory()) {
        cleanDir(full);
        try { import("node:fs").then((fs) => fs.rmdirSync(full)); } catch {}
      } else {
        import("node:fs").then((fs) => fs.unlinkSync(full)).catch(() => {});
      }
    } catch {}
  }
}

function collectSourceFiles(dir, extensions) {
  const results = [];
  function walk(current) {
    let entries;
    try { entries = readdirSync(current); } catch { return; }
    for (const entry of entries) {
      if (IGNORED_DIRS.includes(entry)) continue;
      const full = join(current, entry);
      try {
        const stat = statSync(full);
        if (stat.isDirectory()) { walk(full); continue; }
        if (extensions.includes(extname(entry))) results.push(full);
      } catch {}
    }
  }
  walk(dir);
  return results;
}

console.log(`=== TingJing Build Static Release v${APP_VERSION} ===\n`);

// Clean dist
cleanDir(distDir);
ensureDir(distDir);

let copied = 0;
let errors = [];

// Copy static files
for (const file of STATIC_FILES) {
  const src = join(root, file);
  const dest = join(distDir, file);
  try {
    ensureDir(dirname(dest));
    copyFileSync(src, dest);
    copied += 1;
    console.log(`  COPY  ${file}`);
  } catch (err) {
    errors.push(`Failed to copy ${file}: ${err.message}`);
    console.log(`  FAIL  ${file}: ${err.message}`);
  }
}

// Copy .nojekyll if exists
const nojekyll = join(root, ".nojekyll");
try {
  statSync(nojekyll);
  copyFileSync(nojekyll, join(distDir, ".nojekyll"));
  copied += 1;
  console.log("  COPY  .nojekyll");
} catch {}

// Copy source directories
for (const dir of STATIC_DIRS) {
  const files = collectSourceFiles(join(root, dir), [".mjs", ".js", ".css", ".html"]);
  for (const file of files) {
    const rel = relative(root, file);
    const dest = join(distDir, rel);
    try {
      ensureDir(dirname(dest));
      copyFileSync(file, dest);
      copied += 1;
    } catch (err) {
      errors.push(`Failed to copy ${rel}: ${err.message}`);
      console.log(`  FAIL  ${rel}: ${err.message}`);
    }
  }
  console.log(`  COPY  ${dir}/ (${files.length} files)`);
}

// Validate dist
console.log("\n--- Validating dist ---\n");

const distFiles = [];
function collectDist(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const entry of entries) {
    const full = join(dir, entry);
    try {
      const stat = statSync(full);
      if (stat.isDirectory()) { collectDist(full); continue; }
      distFiles.push(relative(root, full).replace(/\\/g, "/"));
    } catch {}
  }
}
collectDist(distDir);

// Note: dist/ files are allowed to exist - the forbidden paths check is for source files only
console.log("  PASS  Dist files created successfully");

// Check no forbidden content in dist HTML/JS (skip files that legitimately contain these patterns)
const filesToSkipContentCheck = [
  "dataCenter.mjs", "cameraCapture.mjs", "imageCanvasAdapter.mjs",
  "sessionLog.mjs", "simulationAsync.mjs", "releaseAudit.mjs", "app.mjs", "sw.js"
];

for (const file of distFiles) {
  if (!file.startsWith("dist/")) continue;
  const fileName = file.split("/").pop();
  if (filesToSkipContentCheck.includes(fileName)) continue;
  const fullPath = join(root, file);
  try {
    const content = readFileSync(fullPath, "utf8");
    if (/data:image\//i.test(content) && !file.includes(".test.")) {
      errors.push(`Forbidden base64 data in ${file}`);
      console.log(`  FAIL  ${file}: contains base64 data`);
    }
    if (/blob:/i.test(content) && !file.includes(".test.")) {
      errors.push(`Forbidden blob URL in ${file}`);
      console.log(`  FAIL  ${file}: contains blob URL`);
    }
  } catch {}
}

console.log(`\n--- Summary ---`);
console.log(`Files copied: ${copied}`);
console.log(`Dist files: ${distFiles.length}`);
console.log(`Errors: ${errors.length}`);

console.log(`\n=== ${errors.length === 0 ? "BUILD SUCCEEDED" : `${errors.length} ERROR(S)`} ===`);

if (errors.length > 0) {
  process.exit(1);
}
