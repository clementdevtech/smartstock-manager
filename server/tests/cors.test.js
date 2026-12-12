"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const cors = require("cors");
const createCorsOptions = require("../config/cors");

async function startCorsServer(options) {
  const app = express();
  app.use(cors(options));
  app.post("/api/auth/login", (_req, res) => res.sendStatus(204));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  return {
    url: `http://127.0.0.1:${server.address().port}/api/auth/login`,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}

test("CORS preflight supports Android and production frontend auth requests", async (t) => {
  const service = await startCorsServer(createCorsOptions({
    clientOrigin: "https://app.smartstock.example",
  }));
  t.after(() => service.close());

  for (const origin of [
    "https://localhost",
    "capacitor://localhost",
    "https://smartstock-manager.pages.dev",
    "https://app.smartstock.example",
  ]) {
    const response = await fetch(service.url, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,content-type",
      },
    });

    assert.equal(response.status, 204, origin);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.equal(response.headers.get("access-control-allow-credentials"), "true");
    assert.match(response.headers.get("access-control-allow-methods"), /POST/);
    assert.match(response.headers.get("access-control-allow-headers").toLowerCase(), /authorization/);
    assert.match(response.headers.get("access-control-allow-headers").toLowerCase(), /content-type/);
  }
});

test("CORS does not grant an untrusted browser origin access", async (t) => {
  const service = await startCorsServer(createCorsOptions({
    clientOrigin: "https://smartstock-manager.pages.dev",
  }));
  t.after(() => service.close());

  const response = await fetch(service.url, {
    method: "OPTIONS",
    headers: {
      Origin: "https://untrusted.example",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });

  assert.equal(response.headers.get("access-control-allow-origin"), null);
});
