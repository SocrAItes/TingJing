import { PWA_CACHE_VERSION, PWA_CORE_ASSETS } from "./pwa.mjs";
import { APP_VERSION, APP_NAME } from "./version.mjs";

const FORBIDDEN_PATHS = [
  ".agents/",
  ".claude/",
  "artifacts/",
  "dist/",
  "node_modules/",
];

const PRIVACY_RISK_PATTERNS = [
  { pattern: /fetch\s*\(\s*["']https?:\/\/(?!localhost|127\.0\.0\.1|github\.io)/i, description: "External fetch call" },
  { pattern: /new\s+XMLHttpRequest\s*\(/i, description: "XMLHttpRequest constructor" },
  { pattern: /navigator\.sendBeacon\s*\(/i, description: "sendBeacon call" },
  { pattern: /new\s+WebSocket\s*\(\s*["']wss?:\/\/(?!localhost|127\.0\.0\.1)/i, description: "WebSocket connection" },
  { pattern: /firebase\.(initializeApp|auth|firestore)/i, description: "Firebase SDK usage" },
  { pattern: /supabase\.createClient/i, description: "Supabase SDK usage" },
  { pattern: /gtag\s*\(\s*["']event/i, description: "Analytics tracking call" },
  { pattern: /fbq\s*\(\s*["']track/i, description: "Facebook pixel tracking" },
];

const FORBIDDEN_DATA_PATTERNS = [
  { pattern: /data:image\//i, description: "base64 image data" },
  { pattern: /;base64,/i, description: "base64 encoded data" },
  { pattern: /blob:/i, description: "blob: URL" },
  { pattern: /objectUrl/i, description: "objectUrl reference" },
];

export function auditForbiddenPaths(fileList) {
  const violations = [];
  for (const file of fileList) {
    const normalized = file.replace(/\\/g, "/");
    for (const forbidden of FORBIDDEN_PATHS) {
      const normalizedForbidden = forbidden.replace(/\\/g, "/");
      if (normalized.includes(normalizedForbidden)) {
        violations.push({ file, path: forbidden.replace(/[\\/]/g, ""), reason: `Contains forbidden path: ${forbidden}` });
      }
    }
  }
  return { ok: violations.length === 0, violations };
}

export function auditExternalReferences(sourceFiles) {
  const findings = [];
  for (const { file, content } of sourceFiles) {
    // Skip test files, scripts, and docs
    if (file.includes(".test.") || file.includes("scripts/") || file.includes("browser-validate") ||
        file.endsWith(".md") || file === "README.md" || file === "CHANGELOG.md" || file === "PRIVACY.md") continue;
    const externalUrls = content.match(/https?:\/\/[^\s"'`]+/g) ?? [];
    for (const url of externalUrls) {
      if (url.includes("localhost") || url.includes("127.0.0.1") || url.includes("::1")) continue;
      if (url.includes("github.com") && url.includes("/TingJing")) continue;
      if (url.includes("github.io") && url.includes("/TingJing")) continue;
      findings.push({ file, url, reason: "External URL reference" });
    }
  }
  return { ok: findings.length === 0, findings };
}

export function auditPrivacyRisks(sourceFiles) {
  const risks = [];
  for (const { file, content } of sourceFiles) {
    // Skip test files, scripts, and docs
    if (file.includes(".test.") || file.includes("scripts/") || file.includes("browser-validate") ||
        file.endsWith(".md") || file === "README.md" || file === "CHANGELOG.md" || file === "PRIVACY.md") continue;
    // Skip releaseAudit.mjs itself (it contains patterns for checking)
    if (file.includes("releaseAudit.mjs")) continue;
    for (const { pattern, description } of PRIVACY_RISK_PATTERNS) {
      const matches = content.match(new RegExp(pattern, "g"));
      if (matches) {
        risks.push({ file, pattern: description, count: matches.length });
      }
    }
  }
  return { ok: risks.length === 0, risks };
}

export function auditPwaConsistency({ swContent, pwaContent, manifestContent }) {
  const issues = [];

  const swVersionMatch = swContent.match(/CACHE_VERSION\s*=\s*["']([^"']+)["']/);
  const swVersion = swVersionMatch?.[1];
  if (swVersion !== PWA_CACHE_VERSION) {
    issues.push({ field: "sw.js CACHE_VERSION", expected: PWA_CACHE_VERSION, actual: swVersion ?? "not found" });
  }

  const pwaVersionMatch = pwaContent.match(/PWA_CACHE_VERSION\s*=\s*["']([^"']+)["']/);
  const pwaVersion = pwaVersionMatch?.[1];
  if (pwaVersion !== PWA_CACHE_VERSION) {
    issues.push({ field: "pwa.mjs PWA_CACHE_VERSION", expected: PWA_CACHE_VERSION, actual: pwaVersion ?? "not found" });
  }

  if (swVersion && pwaVersion && swVersion !== pwaVersion) {
    issues.push({ field: "SW/PWA version sync", expected: swVersion, actual: pwaVersion });
  }

  try {
    const manifest = JSON.parse(manifestContent);
    if (!manifest.name || !manifest.short_name) {
      issues.push({ field: "manifest name/short_name", expected: "present", actual: "missing" });
    }
    if (!manifest.icons || manifest.icons.length === 0) {
      issues.push({ field: "manifest icons", expected: "at least 1", actual: "none" });
    }
    if (!manifest.start_url) {
      issues.push({ field: "manifest start_url", expected: "present", actual: "missing" });
    }
  } catch {
    issues.push({ field: "manifest JSON parse", expected: "valid JSON", actual: "parse error" });
  }

  const swCoreAssetsMatch = swContent.match(/CORE_ASSETS\s*=\s*\[([\s\S]*?)\]/);
  const pwaCoreAssetsMatch = pwaContent.match(/PWA_CORE_ASSETS\s*=\s*Object\.freeze\(\[([\s\S]*?)\]\)/);

  if (swCoreAssetsMatch && pwaCoreAssetsMatch) {
    const swAssets = swCoreAssetsMatch[1].match(/"[^"]+"/g)?.sort() ?? [];
    const pwaAssets = pwaCoreAssetsMatch[1].match(/"[^"]+"/g)?.sort() ?? [];
    if (JSON.stringify(swAssets) !== JSON.stringify(pwaAssets)) {
      issues.push({ field: "CORE_ASSETS sync", expected: "sw.js and pwa.mjs match", actual: "mismatch" });
    }
  }

  return { ok: issues.length === 0, issues };
}

export function auditDataSecurity(sourceFiles) {
  const issues = [];
  for (const { file, content } of sourceFiles) {
    // Skip test files, scripts, docs, and files that legitimately contain these patterns
    if (file.includes(".test.") || file.includes("scripts/") || file.includes("browser-validate") ||
        file.endsWith(".md") || file === "README.md" || file === "CHANGELOG.md" || file === "PRIVACY.md") continue;
    // Skip files that are part of the validation/data handling system
    if (file.includes("releaseAudit.mjs") || file.includes("dataCenter.mjs") ||
        file.includes("cameraCapture.mjs") || file.includes("imageCanvasAdapter.mjs") ||
        file.includes("sessionLog.mjs") || file.includes("simulationAsync.mjs") ||
        file.includes("app.mjs") || file === "sw.js") continue;
    for (const { pattern, description } of FORBIDDEN_DATA_PATTERNS) {
      if (pattern.test(content)) {
        issues.push({ file, pattern: description, reason: `${description} found in production source` });
      }
    }
  }
  return { ok: issues.length === 0, issues };
}

export function auditReleaseReadiness({ fileList, sourceFiles, swContent, pwaContent, manifestContent }) {
  const forbiddenPaths = auditForbiddenPaths(fileList);
  const externalRefs = auditExternalReferences(sourceFiles);
  const privacyRisks = auditPrivacyRisks(sourceFiles);
  const pwaConsistency = auditPwaConsistency({ swContent, pwaContent, manifestContent });
  const dataSecurity = auditDataSecurity(sourceFiles);

  const allPassed = forbiddenPaths.ok && externalRefs.ok && privacyRisks.ok && pwaConsistency.ok && dataSecurity.ok;

  return {
    ok: allPassed,
    version: APP_VERSION,
    app: APP_NAME,
    checks: {
      forbiddenPaths,
      externalReferences: externalRefs,
      privacyRisks,
      pwaConsistency,
      dataSecurity,
    },
    summary: {
      forbiddenPathCount: forbiddenPaths.violations.length,
      externalRefCount: externalRefs.findings.length,
      privacyRiskCount: privacyRisks.risks.length,
      pwaIssueCount: pwaConsistency.issues.length,
      dataSecurityIssueCount: dataSecurity.issues.length,
    },
  };
}
