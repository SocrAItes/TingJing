const CACHE_VERSION = "tingjing-v2.0";
const APP_CACHE = `${CACHE_VERSION}-app-shell`;

const CORE_ASSETS = [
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
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name.startsWith("tingjing-") && name !== APP_CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  const reply = (payload) => {
    if (event.ports && event.ports[0]) event.ports[0].postMessage(payload);
  };
  const type = event.data?.type;
  if (type === "PING") {
    reply({ ok: true, version: CACHE_VERSION });
    return;
  }
  if (type === "SKIP_WAITING") {
    self.skipWaiting();
    reply({ ok: true, version: CACHE_VERSION });
    return;
  }
  if (type === "GET_CACHE_STATUS") {
    caches.keys().then((cacheNames) => reply({ ok: true, version: CACHE_VERSION, cacheNames }));
    return;
  }
  if (type === "CLEAR_TINGJING_CACHES") {
    caches.keys()
      .then((cacheNames) => Promise.all(cacheNames.filter((name) => name.startsWith("tingjing-")).map((name) => caches.delete(name))).then(() => cacheNames))
      .then((cacheNames) => reply({ ok: true, version: CACHE_VERSION, cacheNames }))
      .catch((error) => reply({ ok: false, version: CACHE_VERSION, error: error.message }));
    return;
  }
  reply({ ok: false, version: CACHE_VERSION, error: `Unsupported message type: ${type}` });
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.protocol === "blob:") return;
  if (url.pathname.includes("/artifacts/") || url.pathname.includes("/.agents/") || url.pathname.includes("/.claude/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, "./index.html"));
    return;
  }

  event.respondWith(cacheFirst(request));
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type !== "opaque") {
    const cache = await caches.open(APP_CACHE);
    cache.put(request, response.clone());
  }
  return response;
}

async function networkFirst(request, fallbackUrl) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(APP_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return (await caches.match(request)) ?? (await caches.match(fallbackUrl));
  }
}
