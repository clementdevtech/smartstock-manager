const APP_CACHE_NAME = "smartstock-app-shell-v1";
const APP_SCOPE_URL = self.registration.scope;
const APP_SCOPE = new URL(APP_SCOPE_URL);
const SHELL_URL = new URL("./", APP_SCOPE_URL).href;
const STATIC_PATHS = ["assets/", "scanner-assets/", "wasm/"]
  .map((path) => new URL(path, APP_SCOPE_URL).pathname);
const STATIC_FILES = [new URL("barcodeWorker.js", APP_SCOPE_URL).pathname];

function isWithinAppScope(url) {
  return url.origin === APP_SCOPE.origin && url.pathname.startsWith(APP_SCOPE.pathname);
}

function isStaticAsset(url) {
  return STATIC_PATHS.some((path) => url.pathname.startsWith(path))
    || STATIC_FILES.includes(url.pathname)
    || /\.(?:m?js|css|png|jpe?g|webp|svg|ico|woff2?)$/i.test(url.pathname);
}

async function cacheAppShell() {
  const cache = await caches.open(APP_CACHE_NAME);
  const response = await fetch(SHELL_URL);
  if (!response.ok) throw new Error(`Could not cache app shell (${response.status}).`);

  const html = await response.clone().text();
  await cache.put(SHELL_URL, response);
  const assets = new Set();
  for (const [, assetPath] of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
    const url = new URL(assetPath, SHELL_URL);
    if (!/\.(?:m?js|css|png|jpe?g|webp|svg|ico|woff2?)$/i.test(url.pathname)) continue;
    if (isWithinAppScope(url)) assets.add(url.href);
  }

  await Promise.all([...assets].map(async (assetUrl) => {
    const assetResponse = await fetch(assetUrl);
    if (!assetResponse.ok) throw new Error(`Could not cache app asset (${assetResponse.status}): ${assetUrl}`);
    await cache.put(assetUrl, assetResponse);
  }));
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    await cacheAppShell();
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter((name) => name.startsWith("smartstock-app-shell-") && name !== APP_CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const pathWithinScope = url.pathname.slice(APP_SCOPE.pathname.length);
  if (
    !isWithinAppScope(url)
    || pathWithinScope === "api"
    || pathWithinScope.startsWith("api/")
  ) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(APP_CACHE_NAME);
          await cache.put(SHELL_URL, response.clone());
        }
        return response;
      } catch (error) {
        const cachedShell = await caches.match(SHELL_URL);
        if (cachedShell) return cachedShell;
        throw error;
      }
    })());
    return;
  }

  if (!isStaticAsset(url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(APP_CACHE_NAME);
    const cachedResponse = await cache.match(request);
    if (cachedResponse) return cachedResponse;

    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});
