import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { execFileSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

const {
  auditReleaseReadiness,
} = await import("../src/mahjong/releaseAudit.mjs");

const { APP_VERSION } = await import("../src/mahjong/version.mjs");

function collectFiles(dir, extensions, ignored = []) {
  const results = [];
  function walk(current) {
    let entries;
    try { entries = readdirSync(current); } catch { return; }
    for (const entry of entries) {
      const full = join(current, entry);
      const rel = full.replace(/\\/g, "/").replace(dir.replace(/\\/g, "/") + "/", "");
      if (ignored.some((p) => rel.startsWith(p) || rel.includes("/" + p) || rel.includes("\\" + p))) continue;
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

function getGitTrackedFiles() {
  try {
    const output = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", timeout: 10000 });
    return output.split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

const ignoredPaths = [".agents", ".claude", "artifacts", "dist", "node_modules", ".git", "research", ".venv-mcr"];
const sourceExts = [".mjs", ".js", ".html", ".css"];

const allFiles = [
  ...collectFiles(root, sourceExts, ignoredPaths),
  join(root, "sw.js"),
  join(root, "index.html"),
  join(root, "styles.css"),
  join(root, "manifest.webmanifest"),
];

const sourceFiles = allFiles
  .filter((f) => [".mjs", ".js", ".html", ".css"].includes(extname(f)))
  .map((file) => ({
    file: file.replace(/\\/g, "/").replace(root.replace(/\\/g, "/") + "/", ""),
    content: readFileSync(file, "utf8"),
  }));

const swContent = readFileSync(join(root, "sw.js"), "utf8");
const pwaContent = readFileSync(join(root, "src/mahjong/pwa.mjs"), "utf8");
const manifestContent = readFileSync(join(root, "manifest.webmanifest"), "utf8");

// Use git ls-files for forbidden path checks so ignored-but-tracked files are still caught.
const gitTrackedFiles = getGitTrackedFiles();
const fileListForForbidden = gitTrackedFiles.length > 0 ? gitTrackedFiles : allFiles.map((f) => f.replace(/\\/g, "/").replace(root.replace(/\\/g, "/") + "/", ""));

console.log(`=== TingJing Release Audit v${APP_VERSION} ===\n`);

const result = auditReleaseReadiness({
  fileList: fileListForForbidden,
  sourceFiles: sourceFiles.map(({ file, content }) => ({ file: file.replace(/\\/g, "/").replace(root.replace(/\\/g, "/") + "/", ""), content })),
  swContent,
  pwaContent,
  manifestContent,
});

function printCheck(name, check) {
  const status = check.ok ? "PASS" : "FAIL";
  console.log(`  ${status}  ${name}`);
  if (!check.ok) {
    const items = check.violations ?? check.findings ?? check.risks ?? check.issues ?? [];
    for (const item of items.slice(0, 10)) {
      const detail = item.file ?? item.field ?? item.pattern ?? item.url ?? "";
      const reason = item.reason ?? item.description ?? item.expected ?? "";
      console.log(`        ${detail}${reason ? ": " + reason : ""}`);
    }
    if (items.length > 10) console.log(`        ... and ${items.length - 10} more`);
  }
}

printCheck("Forbidden paths", result.checks.forbiddenPaths);
printCheck("External references", result.checks.externalReferences);
printCheck("Privacy risks", result.checks.privacyRisks);
printCheck("PWA consistency", result.checks.pwaConsistency);
printCheck("Data security", result.checks.dataSecurity);

console.log(`\n--- Summary ---`);
console.log(`Forbidden paths: ${result.summary.forbiddenPathCount}`);
console.log(`External refs: ${result.summary.externalRefCount}`);
console.log(`Privacy risks: ${result.summary.privacyRiskCount}`);
console.log(`PWA issues: ${result.summary.pwaIssueCount}`);
console.log(`Data security issues: ${result.summary.dataSecurityIssueCount}`);

const total = result.summary.forbiddenPathCount + result.summary.externalRefCount +
  result.summary.privacyRiskCount + result.summary.pwaIssueCount + result.summary.dataSecurityIssueCount;

console.log(`\n=== ${result.ok ? "ALL CHECKS PASSED" : `${total} ISSUE(S) FOUND`} ===`);

if (!result.ok) {
  process.exit(1);
}
