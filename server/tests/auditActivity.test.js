const test = require("node:test");
const assert = require("node:assert/strict");
const EventEmitter = require("node:events");
const http = require("node:http");
const express = require("express");
const { createAuditActivity } = require("../middleware/auditActivity");

function createResponse(statusCode) {
  const response = new EventEmitter();
  response.statusCode = statusCode;
  return response;
}

test("audit middleware stores successful authenticated writes without request bodies", async () => {
  const calls = [];
  const middleware = createAuditActivity(async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [] };
  }, () => {});
  const req = {
    method: "POST",
    path: "/api/super-admin/admins",
    originalUrl: "/api/super-admin/admins?token=not-for-logs",
    baseUrl: "",
    route: { path: "/admins" },
    body: { password: "must-not-be-recorded" },
    user: {
      id: "admin-1",
      adminId: "admin-1",
      storeId: "store-1",
      name: "Platform Admin",
      email: "admin@example.com",
      role: "superadmin",
    },
  };
  const res = createResponse(201);
  let continued = false;

  middleware(req, res, () => { continued = true; });
  res.emit("finish");
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(continued, true);
  assert.equal(calls.length, 4);
  assert.match(calls[0].sql, /CREATE TABLE IF NOT EXISTS smartstock_audit_events/);
  assert.match(calls[1].sql, /CREATE INDEX IF NOT EXISTS smartstock_audit_events_store_created_idx/);
  assert.match(calls[2].sql, /CREATE INDEX IF NOT EXISTS smartstock_audit_events_created_idx/);
  assert.match(calls[3].sql, /INSERT INTO smartstock_audit_events/);
  assert.equal(calls[3].params[7], "/api/super-admin/admins");
  assert.equal(calls[3].params[8], 201);
  assert.equal(JSON.stringify(calls).includes("must-not-be-recorded"), false);
  assert.equal(JSON.stringify(calls).includes("not-for-logs"), false);
});

test("audit middleware records authenticated failures and ignores unauthenticated and heartbeat requests", async () => {
  const calls = [];
  const middleware = createAuditActivity(async (sql, params) => {
    calls.push([sql, params]);
    return { rows: [] };
  }, () => {});
  const baseRequest = {
    method: "POST",
    path: "/api/items",
    route: { path: "/" },
    user: { id: "user-1", role: "admin", storeId: "store-1" },
  };

  const unauthenticatedResponse = createResponse(200);
  middleware({ ...baseRequest, user: null }, unauthenticatedResponse, () => {});
  unauthenticatedResponse.emit("finish");

  const failedResponse = createResponse(400);
  middleware(baseRequest, failedResponse, () => {});
  failedResponse.emit("finish");

  const heartbeatResponse = createResponse(204);
  middleware({
    ...baseRequest,
    path: "/api/activity/heartbeat",
  }, heartbeatResponse, () => {});
  heartbeatResponse.emit("finish");

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 4);
  assert.match(calls[3][0], /INSERT INTO smartstock_audit_events/);
  assert.equal(calls[3][1][8], 400);
});

test("audit middleware ignores heartbeat requests mounted under the activity route", async () => {
  const calls = [];
  const middleware = createAuditActivity(async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [] };
  }, () => {});
  const activity = express.Router();
  activity.post("/heartbeat", (req, res) => {
    req.user = { id: "user-1", role: "employee", storeId: "store-1" };
    res.status(204).end();
  });
  const app = express();
  app.use(middleware);
  app.use("/api/activity", activity);
  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, () => resolve(listeningServer));
  });

  try {
    await new Promise((resolve, reject) => {
      const request = http.request({
        host: "127.0.0.1",
        port: server.address().port,
        path: "/api/activity/heartbeat",
        method: "POST",
      }, (response) => {
        response.resume();
        response.on("end", resolve);
      });
      request.on("error", reject);
      request.end();
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("audit middleware records mounted route templates without request identifiers", async () => {
  const calls = [];
  const middleware = createAuditActivity(async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [] };
  }, () => {});
  const api = express.Router();
  api.use(middleware);
  api.post("/admins/:adminId", (req, res) => {
    req.user = { id: "super-1", role: "superadmin" };
    res.status(201).end();
  });
  const app = express();
  app.use("/api/super-admin", api);
  const server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, () => resolve(listeningServer));
  });

  try {
    await new Promise((resolve, reject) => {
      const request = http.request({
        host: "127.0.0.1",
        port: server.address().port,
        path: "/api/super-admin/admins/sensitive-id?secret=hidden",
        method: "POST",
      }, (response) => {
        response.resume();
        response.on("end", resolve);
      });
      request.on("error", reject);
      request.end();
    });
    await new Promise((resolve) => setImmediate(resolve));
    const insert = calls.find((call) => /INSERT INTO smartstock_audit_events/.test(call.sql));
    assert.ok(insert);
    assert.equal(insert.params[7], "/api/super-admin/admins/:adminId");
    assert.equal(JSON.stringify(insert.params).includes("sensitive-id"), false);
    assert.equal(JSON.stringify(insert.params).includes("hidden"), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
