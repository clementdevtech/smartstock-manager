import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const serviceWorkerSource = await readFile(
  new URL("../../../public/sw.js", import.meta.url),
  "utf8",
);

function createServiceWorkerHarness() {
  const listeners = {};
  const entries = new Map();
  const deletedCaches = [];
  const cacheNames = [
    "smartstock-app-shell-v0",
    "smartstock-transformers-cache",
    "smartstock-scanner-ocr",
  ];
  const cacheKey = (request) => (typeof request === "string" ? request : request.url);
  const cache = {
    async match(request) {
      return entries.get(cacheKey(request))?.clone();
    },
    async put(request, response) {
      entries.set(cacheKey(request), response.clone());
    },
  };
  const caches = {
    async open(name) {
      if (!cacheNames.includes(name)) cacheNames.push(name);
      return cache;
    },
    async match(request) {
      return cache.match(request);
    },
    async keys() {
      return [...cacheNames];
    },
    async delete(name) {
      deletedCaches.push(name);
      return true;
    },
  };
  const self = {
    registration: { scope: "https://scanner.example/app/" },
    clients: { claim: async () => {} },
    addEventListener(type, listener) {
      listeners[type] = listener;
    },
    skipWaiting: async () => {},
  };
  let fetchImplementation = async (url) => new Response(`resource: ${url}`);
  const fetchCalls = [];
  const fetch = async (request) => {
    const url = typeof request === "string" ? request : request.url;
    fetchCalls.push(url);
    return fetchImplementation(url);
  };

  vm.runInNewContext(serviceWorkerSource, {
    self,
    caches,
    fetch,
    URL,
    Promise,
    Set,
  });

  return {
    listeners,
    entries,
    deletedCaches,
    fetchCalls,
    setFetchImplementation(implementation) {
      fetchImplementation = implementation;
    },
  };
}

test("offline shell precaches only same-origin app scripts and styles", async () => {
  const harness = createServiceWorkerHarness();
  const shellHtml = [
    '<script type="module" src="./assets/main.js"></script>',
    '<link rel="modulepreload" href="./assets/vendor.js">',
    '<link rel="stylesheet" href="./assets/app.css">',
    '<link rel="apple-touch-icon" href="./logo.png">',
    '<script src="https://third-party.example/remote.js"></script>',
    '<link rel="preload" href="https://models.example/model.onnx">',
  ].join("");
  harness.setFetchImplementation(async (url) => (
    url === "https://scanner.example/app/"
      ? new Response(shellHtml)
      : new Response(`resource: ${url}`)
  ));

  let installPromise;
  harness.listeners.install({
    waitUntil(promise) {
      installPromise = promise;
    },
  });
  await installPromise;

  assert.deepEqual(
    [...harness.entries.keys()].sort(),
    [
      "https://scanner.example/app/",
      "https://scanner.example/app/assets/app.css",
      "https://scanner.example/app/assets/main.js",
      "https://scanner.example/app/assets/vendor.js",
      "https://scanner.example/app/logo.png",
    ],
  );
  assert.equal(harness.fetchCalls.some((url) => url.includes("third-party.example")), false);
  assert.equal(harness.fetchCalls.some((url) => url.includes("model.onnx")), false);
});

test("offline shell keeps APIs external to its cache and serves cached navigation offline", async () => {
  const harness = createServiceWorkerHarness();
  harness.setFetchImplementation(async (url) => (
    url === "https://scanner.example/app/"
      ? new Response('<script src="./assets/runtime.js"></script>')
      : new Response(`resource: ${url}`)
  ));
  let installPromise;
  harness.listeners.install({
    waitUntil(promise) {
      installPromise = promise;
    },
  });
  await installPromise;

  const fetchCount = harness.fetchCalls.length;
  let staticResponse;
  harness.listeners.fetch({
    request: { method: "GET", url: "https://scanner.example/app/assets/runtime.js" },
    respondWith(promise) {
      staticResponse = promise;
    },
  });
  assert.equal(await (await staticResponse).text(), "resource: https://scanner.example/app/assets/runtime.js");
  assert.equal(harness.fetchCalls.length, fetchCount);

  let activatePromise;
  harness.listeners.activate({
    waitUntil(promise) {
      activatePromise = promise;
    },
  });
  await activatePromise;
  assert.deepEqual(harness.deletedCaches, ["smartstock-app-shell-v0"]);

  let apiResponse;
  harness.listeners.fetch({
    request: { method: "GET", url: "https://scanner.example/app/api/inventory" },
    respondWith(promise) {
      apiResponse = promise;
    },
  });
  assert.equal(apiResponse, undefined);

  let externalResponse;
  harness.listeners.fetch({
    request: { method: "GET", url: "https://models.example/model.onnx" },
    respondWith(promise) {
      externalResponse = promise;
    },
  });
  assert.equal(externalResponse, undefined);

  harness.setFetchImplementation(async () => {
    throw new TypeError("offline");
  });
  let navigationResponse;
  harness.listeners.fetch({
    request: {
      method: "GET",
      mode: "navigate",
      url: "https://scanner.example/app/scanner",
    },
    respondWith(promise) {
      navigationResponse = promise;
    },
  });
  assert.equal((await navigationResponse).status, 200);
  assert.equal(harness.deletedCaches.includes("smartstock-transformers-cache"), false);
});
