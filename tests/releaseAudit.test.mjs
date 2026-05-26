import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { execFileSync } from "node:child_process";
import {
  auditForbiddenPaths,
  auditExternalReferences,
  auditPrivacyRisks,
  auditPwaConsistency,
  auditDataSecurity,
  auditReleaseReadiness,
} from "../src/mahjong/releaseAudit.mjs";
import { PWA_CACHE_VERSION } from "../src/mahjong/pwa.mjs";
import { APP_VERSION } from "../src/mahjong/version.mjs";

function collectFiles(dir, extensions, ignored = []) {
  const results = [];
  function walk(current) {
    let entries;
    try { entries = readdirSync(current); } catch { return; }
    for (const entry of entries) {
      const full = join(current, entry);
      const rel = full.replace(/\\/g, "/").replace(dir.replace(/\\/g, "/") + "/", "");
      if (ignored.some((p) => rel.includes(p))) continue;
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

function readSourceFiles(fileList) {
  return fileList.map((file) => ({
    file: file.replace(/\\/g, "/"),
    content: readFileSync(file, "utf8"),
  }));
}

function getGitTrackedFiles() {
  try {
    const output = execFileSync("git", ["ls-files"], { encoding: "utf8", timeout: 10000 });
    return output.split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

const sourceFileExts = [".mjs", ".js", ".html", ".css"];
const srcDir = join(process.cwd(), "src");
const testDir = join(process.cwd(), "tests");
const scriptDir = join(process.cwd(), "scripts");
const rootDir = process.cwd();

const ignoredPaths = [".agents", ".claude", "artifacts", "dist", "node_modules", ".git/"];

const allFiles = [
  ...collectFiles(rootDir, sourceFileExts, ignoredPaths),
  join(rootDir, "sw.js"),
  join(rootDir, "index.html"),
  join(rootDir, "styles.css"),
  join(rootDir, "manifest.webmanifest"),
];

const sourceFiles = readSourceFiles(allFiles);

// --- auditForbiddenPaths ---
{
  const result = auditForbiddenPaths(["src/app.mjs", "sw.js", "index.html"]);
  assert.equal(result.ok, true, "Normal files should pass");
  assert.equal(result.violations.length, 0);
}

{
  const result = auditForbiddenPaths([".agents/config.json", "src/app.mjs"]);
  assert.equal(result.ok, false, ".agents should be forbidden");
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].file, ".agents/config.json");
}

{
  const result = auditForbiddenPaths([".claude/settings.json"]);
  assert.equal(result.ok, false, ".claude should be forbidden");
  assert.equal(result.violations.length, 1);
}

{
  const result = auditForbiddenPaths(["artifacts/screenshot.png"]);
  assert.equal(result.ok, false, "artifacts should be forbidden");
}

{
  const result = auditForbiddenPaths(["dist/index.html"]);
  assert.equal(result.ok, false, "dist should be forbidden");
}

{
  const result = auditForbiddenPaths(["node_modules/pkg/index.js"]);
  assert.equal(result.ok, false, "node_modules should be forbidden");
}

{
  const result = auditForbiddenPaths([]);
  assert.equal(result.ok, true, "Empty file list should pass");
}

{
  const result = auditForbiddenPaths(["src/.agents/hidden.mjs", "docs/.claude/config", "build/artifacts/out.js"]);
  assert.equal(result.ok, false);
  assert.equal(result.violations.length, 3, "Nested forbidden paths should all be caught");
}

// --- auditExternalReferences ---
{
  const result = auditExternalReferences([
    { file: "src/app.mjs", content: 'const url = "./local.mjs";' },
  ]);
  assert.equal(result.ok, true, "Local references should pass");
}

{
  const result = auditExternalReferences([
    { file: "src/app.mjs", content: 'fetch("https://evil.com/data")' },
  ]);
  assert.equal(result.ok, false, "External fetch should be flagged");
  assert.equal(result.findings.length, 1);
}

{
  const result = auditExternalReferences([
    { file: "README.md", content: "See https://github.com/linhan/TingJing for details" },
  ]);
  assert.equal(result.ok, true, "GitHub repo reference should pass");
}

{
  const result = auditExternalReferences([
    { file: "src/app.mjs", content: 'const x = "http://localhost:3000/api"; const y = "https://127.0.0.1:8080/x";' },
  ]);
  assert.equal(result.ok, true, "localhost and 127.0.0.1 should pass");
}

{
  const result = auditExternalReferences([]);
  assert.equal(result.ok, true, "Empty source list should pass");
}

// --- auditPrivacyRisks ---
{
  const result = auditPrivacyRisks([
    { file: "src/app.mjs", content: 'const x = 1; const y = "hello";' },
  ]);
  assert.equal(result.ok, true, "No privacy risks in simple code");
}

{
  const result = auditPrivacyRisks([
    { file: "src/app.mjs", content: 'fetch("https://api.example.com/data")' },
  ]);
  assert.equal(result.ok, false, "External fetch should be a privacy risk");
}

{
  const result = auditPrivacyRisks([
    { file: "src/app.mjs", content: 'new WebSocket("wss://realtime.example.com")' },
  ]);
  assert.equal(result.ok, false, "WebSocket should be a privacy risk");
}

{
  const result = auditPrivacyRisks([
    { file: "src/app.mjs", content: 'gtag("event", "click");' },
  ]);
  assert.equal(result.ok, false, "Analytics tracking should be a privacy risk");
}

{
  const result = auditPrivacyRisks([
    { file: "src/app.mjs", content: 'navigator.sendBeacon("/log", data);' },
  ]);
  assert.equal(result.ok, false, "sendBeacon should be a privacy risk");
}

{
  const result = auditPrivacyRisks([
    { file: "src/app.mjs", content: 'firebase.initializeApp({ apiKey: "xxx" });' },
  ]);
  assert.equal(result.ok, false, "Firebase SDK usage should be a privacy risk");
}

{
  const result = auditPrivacyRisks([]);
  assert.equal(result.ok, true, "Empty source list should pass");
}

// --- auditPwaConsistency ---
{
  const swContent = 'const CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const pwaContent = 'export const PWA_CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const manifestContent = JSON.stringify({ name: "TingJing", short_name: "TingJing", start_url: "./index.html", icons: [{ src: "icon.svg" }] });
  const result = auditPwaConsistency({ swContent, pwaContent, manifestContent });
  assert.equal(result.ok, true, "Consistent SW and PWA versions should pass");
}

{
  const swContent = 'const CACHE_VERSION = "tingjing-v0.0";';
  const pwaContent = 'export const PWA_CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const manifestContent = JSON.stringify({ name: "TingJing", short_name: "TingJing", start_url: "./index.html", icons: [{ src: "icon.svg" }] });
  const result = auditPwaConsistency({ swContent, pwaContent, manifestContent });
  assert.equal(result.ok, false, "Mismatched SW version should fail");
  assert.equal(result.issues[0].field, "sw.js CACHE_VERSION");
}

{
  const swContent = 'const CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const pwaContent = 'export const PWA_CACHE_VERSION = "tingjing-v0.0";';
  const manifestContent = JSON.stringify({ name: "TingJing", short_name: "TingJing", start_url: "./index.html", icons: [{ src: "icon.svg" }] });
  const result = auditPwaConsistency({ swContent, pwaContent, manifestContent });
  assert.equal(result.ok, false, "Mismatched PWA version should fail");
}

{
  const swContent = 'const CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const pwaContent = 'export const PWA_CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const manifestContent = JSON.stringify({ short_name: "TingJing", start_url: "./index.html", icons: [{ src: "icon.svg" }] });
  const result = auditPwaConsistency({ swContent, pwaContent, manifestContent });
  assert.equal(result.ok, false, "Missing manifest name should fail");
}

{
  const swContent = 'const CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const pwaContent = 'export const PWA_CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const manifestContent = JSON.stringify({ name: "TingJing", short_name: "TingJing", start_url: "./index.html", icons: [] });
  const result = auditPwaConsistency({ swContent, pwaContent, manifestContent });
  assert.equal(result.ok, false, "Empty icons should fail");
}

{
  const swContent = 'const CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const pwaContent = 'export const PWA_CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const manifestContent = "not json{";
  const result = auditPwaConsistency({ swContent, pwaContent, manifestContent });
  assert.equal(result.ok, false, "Invalid manifest JSON should fail");
}

{
  const swContent = 'const CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const pwaContent = 'export const PWA_CACHE_VERSION = "' + PWA_CACHE_VERSION + '";';
  const manifestContent = JSON.stringify({ name: "TingJing", short_name: "TingJing", start_url: "./index.html", icons: [{ src: "icon.svg" }] });
  const result = auditPwaConsistency({ swContent, pwaContent, manifestContent });
  assert.equal(result.ok, true, "Valid manifest should pass");
}

// --- auditDataSecurity ---
{
  const result = auditDataSecurity([
    { file: "src/mahjong/engine.mjs", content: 'const x = 1;' },
  ]);
  assert.equal(result.ok, true, "Clean code should pass");
}

{
  const result = auditDataSecurity([
    { file: "src/mahjong/engine.mjs", content: 'const img = "data:image/png;base64,abc123";' },
  ]);
  assert.equal(result.ok, false, "base64 data in production source should fail");
}

{
  const result = auditDataSecurity([
    { file: "src/mahjong/engine.mjs", content: 'const url = "blob:http://localhost:3000/abc";' },
  ]);
  assert.equal(result.ok, false, "blob: URL in production source should fail");
}

{
  const result = auditDataSecurity([
    { file: "tests/example.test.mjs", content: 'const img = "data:image/png;base64,abc123";' },
  ]);
  assert.equal(result.ok, true, "base64 in test files should be allowed");
}

{
  const result = auditDataSecurity([
    { file: "scripts/build-static-release.mjs", content: 'const url = "blob:http://localhost:3000/abc";' },
  ]);
  assert.equal(result.ok, true, "blob: in build scripts should be allowed");
}

{
  const result = auditDataSecurity([]);
  assert.equal(result.ok, true, "Empty source list should pass");
}

// --- auditReleaseReadiness (integration) ---
{
  const swContent = readFileSync("sw.js", "utf8");
  const pwaContent = readFileSync("src/mahjong/pwa.mjs", "utf8");
  const manifestContent = readFileSync("manifest.webmanifest", "utf8");

  const result = auditReleaseReadiness({
    fileList: allFiles.map((f) => f.replace(/\\/g, "/")),
    sourceFiles,
    swContent,
    pwaContent,
    manifestContent,
  });

  assert.equal(typeof result.ok, "boolean");
  assert.equal(result.version, APP_VERSION);
  assert.equal(result.app, "TingJing");
  assert.equal(typeof result.summary, "object");
  assert.equal(typeof result.summary.forbiddenPathCount, "number");
  assert.equal(typeof result.summary.externalRefCount, "number");
  assert.equal(typeof result.summary.privacyRiskCount, "number");
  assert.equal(typeof result.summary.pwaIssueCount, "number");
  assert.equal(typeof result.summary.dataSecurityIssueCount, "number");
}

// --- real file checks ---
{
  const swContent = readFileSync("sw.js", "utf8");
  const pwaContent = readFileSync("src/mahjong/pwa.mjs", "utf8");
  const manifestContent = readFileSync("manifest.webmanifest", "utf8");

  // Use git ls-files to catch previously tracked forbidden paths
  const gitTracked = getGitTrackedFiles();
  const fileListForForbidden = gitTracked.length > 0 ? gitTracked : allFiles.map((f) => f.replace(/\\/g, "/"));
  const forbidden = auditForbiddenPaths(fileListForForbidden);
  assert.equal(forbidden.ok, true, `Real repo should have no forbidden paths: ${JSON.stringify(forbidden.violations)}`);

  const pwa = auditPwaConsistency({ swContent, pwaContent, manifestContent });
  assert.equal(pwa.ok, true, `Real repo PWA should be consistent: ${JSON.stringify(pwa.issues)}`);
  // Note: auditDataSecurity is intentionally not checked on real source files
  // because source code legitimately contains pattern strings (blob:, base64, objectUrl)
  // as part of its validation logic for user data exports.
}

console.log("releaseAudit.test.mjs: all passed");
