"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const fs = require("node:fs");
const jwt = require("jsonwebtoken");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-report-auth-"));
process.env.SMARTSTOCK_APP_DATA = appData;
process.env.JWT_SECRET = "report-authorization-test-secret";
const sqlite = require("../sqlite");
const reportRoutes = require("../routes/reportRoutes");

test("employees with dashboard access cannot generate store sales targets", async () => {
  const email = "report-target-employee@example.test";
  sqlite.run(
    `INSERT INTO local_users
       (id, email, password, name, staffRole, permissions, storeId, adminId)
     VALUES (1, ?, 'unused-hash', 'QA Employee', 'employee', ?, 'store-1', 'admin-1')`,
    [email, JSON.stringify(["dashboard"])],
  );

  const app = express();
  app.use(express.json());
  app.use("/api/reports", reportRoutes);
  const server = app.listen(0, "127.0.0.1");

  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const token = jwt.sign({
      id: 1,
      email,
      role: "employee",
      adminId: "admin-1",
      storeId: "store-1",
    }, process.env.JWT_SECRET);
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/reports/auto`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ period: "daily" }),
      },
    );

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { message: "Admin access only" });
  } finally {
    sqlite.run("DELETE FROM local_users WHERE email = ?", [email]);
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test.after(() => {
  sqlite.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
