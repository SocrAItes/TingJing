export const PWA_CACHE_VERSION = "tingjing-v2.0";

export const PWA_CORE_ASSETS = Object.freeze([
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./assets/tingjing-icon.svg",
  "./src/app.mjs",
  "./src/mahjong/cache.mjs",
  "./src/mahjong/cameraCapture.mjs",
  "./src/mahjong/captureSession.mjs",
  "./src/mahjong/dataCenter.mjs",
  "./src/mahjong/defense.mjs",
  "./src/mahjong/engine.mjs",
  "./src/mahjong/ev.mjs",
  "./src/mahjong/exampleScenarios.mjs",
  "./src/mahjong/imageCanvasAdapter.mjs",
  "./src/mahjong/imageInput.mjs",
  "./src/mahjong/imageRecognition.mjs",
  "./src/mahjong/melds.mjs",
  "./src/mahjong/patterns.mjs",
  "./src/mahjong/productMode.mjs",
  "./src/mahjong/pwa.mjs",
  "./src/mahjong/random.mjs",
  "./src/mahjong/releaseAudit.mjs",
  "./src/mahjong/review.mjs",
  "./src/mahjong/rulePacks.mjs",
  "./src/mahjong/rules.mjs",
  "./src/mahjong/scoring.mjs",
  "./src/mahjong/sessionLog.mjs",
  "./src/mahjong/sessionReplay.mjs",
  "./src/mahjong/sessionStats.mjs",
  "./src/mahjong/shanten.mjs",
  "./src/mahjong/simulation.mjs",
  "./src/mahjong/simulationAsync.mjs",
  "./src/mahjong/simulationWorker.mjs",
  "./src/mahjong/storage.mjs",
  "./src/mahjong/strategy.mjs",
  "./src/mahjong/table.mjs",
  "./src/mahjong/tileCorrection.mjs",
  "./src/mahjong/tiles.mjs",
  "./src/mahjong/training.mjs",
  "./src/mahjong/ukeire.mjs",
  "./src/mahjong/version.mjs",
  "./src/mahjong/visionTemplates.mjs",
]);

export function getPwaSupportStatus({ navigatorLike = globalThis.navigator, locationLike = globalThis.location } = {}) {
  const errors = [];
  const warnings = [];
  const protocol = locationLike?.protocol ?? "";
  const hostname = locationLike?.hostname ?? "";
  const isLocalhost = ["localhost", "127.0.0.1", "::1"].includes(hostname);
  const requiresSecureContext = protocol !== "https:" && !isLocalhost;
  const hasServiceWorker = Boolean(navigatorLike?.serviceWorker);

  if (!hasServiceWorker) errors.push("Service Worker is not available in this browser.");
  if (protocol === "file:") errors.push("Service Worker is unavailable from file://. Use localhost or HTTPS.");
  else if (requiresSecureContext) warnings.push("Service Worker usually requires HTTPS or localhost.");

  return {
    supported: hasServiceWorker && protocol !== "file:" && !requiresSecureContext,
    requiresSecureContext,
    canUseServiceWorker: hasServiceWorker,
    canRegister: hasServiceWorker && protocol !== "file:" && !requiresSecureContext,
    warnings,
    errors,
  };
}

export function normalizeServiceWorkerState(registration) {
  if (!registration) {
    return {
      registered: false,
      installing: false,
      waiting: false,
      active: false,
      scope: "",
      updateFound: false,
    };
  }
  return {
    registered: true,
    installing: Boolean(registration.installing),
    waiting: Boolean(registration.waiting),
    active: Boolean(registration.active),
    scope: registration.scope ?? "",
    updateFound: Boolean(registration.waiting || registration.installing),
  };
}

export async function registerTingJingServiceWorker({
  navigatorLike = globalThis.navigator,
  locationLike = globalThis.location,
  scriptUrl = "./sw.js",
} = {}) {
  const support = getPwaSupportStatus({ navigatorLike, locationLike });
  if (!support.canRegister) {
    return {
      ok: false,
      support,
      registration: null,
      state: normalizeServiceWorkerState(null),
      errors: support.errors.length ? support.errors : support.warnings,
      warnings: support.warnings,
    };
  }
  try {
    const registration = await navigatorLike.serviceWorker.register(scriptUrl);
    return {
      ok: true,
      support,
      registration,
      state: normalizeServiceWorkerState(registration),
      errors: [],
      warnings: support.warnings,
    };
  } catch (error) {
    return {
      ok: false,
      support,
      registration: null,
      state: normalizeServiceWorkerState(null),
      errors: [error.message],
      warnings: support.warnings,
    };
  }
}

export function getOnlineStatus(navigatorLike = globalThis.navigator) {
  if (!navigatorLike || typeof navigatorLike.onLine !== "boolean") return { online: true, known: false };
  return { online: navigatorLike.onLine, known: true };
}

export async function sendServiceWorkerMessage({
  navigatorLike = globalThis.navigator,
  message,
  timeoutMs = 2000,
  messageChannelFactory = () => new MessageChannel(),
} = {}) {
  const controller = navigatorLike?.serviceWorker?.controller;
  if (!controller) {
    return { ok: false, error: "No active Service Worker controller.", response: null };
  }
  if (typeof messageChannelFactory !== "function") {
    return { ok: false, error: "MessageChannel is unavailable.", response: null };
  }

  let channel;
  try {
    channel = messageChannelFactory();
  } catch (error) {
    return { ok: false, error: error.message, response: null };
  }

  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        channel.port1.close();
        channel.port2.close();
      } catch {}
      resolve({ ok: false, error: "Service Worker message timed out.", response: null });
    }, timeoutMs);

    channel.port1.onmessage = (event) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        channel.port1.close();
        channel.port2.close();
      } catch {}
      resolve({ ok: Boolean(event.data?.ok), error: event.data?.error ?? "", response: event.data ?? null });
    };

    try {
      controller.postMessage(message, [channel.port2]);
    } catch (error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: error.message, response: null });
    }
  });
}

export function createPwaDiagnostics({ support, registration, online, cacheStatus = null } = {}) {
  return {
    support: support ?? getPwaSupportStatus(),
    serviceWorker: normalizeServiceWorkerState(registration),
    online: online ?? getOnlineStatus(),
    cacheStatus,
    version: PWA_CACHE_VERSION,
  };
}
