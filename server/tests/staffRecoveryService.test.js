"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-staff-recovery-"));
process.env.SMARTSTOCK_APP_DATA = appData;
delete process.env.DATABASE_URL;
delete process.env.SMARTSTOCK_DATABASE_URL;

const databaseConfig = require("../config/db");
databaseConfig.dbStatus = () => ({ connected: false });
const database = require("../sqlite");
const { purgeExpiredStaffRecords } = require("../services/staffRecoveryService");

test("offline purge removes only synced records past the 30-day recovery window", async () => {
  const expiredAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
  const recentAt = new Date().toISOString();

  database.run(
    `INSERT INTO local_users
       (email, password, syncStatus, deletedAt)
     VALUES (?, ?, ?, ?), (?, ?, ?, ?), (?, ?, ?, ?)`,
    [
      "expired@example.test",
      "hash",
      "deleted",
      expiredAt,
      "pending@example.test",
      "hash",
      "pending",
      expiredAt,
      "recent@example.test",
      "hash",
      "deleted",
      recentAt,
    ],
  );
  database.run(
    `INSERT INTO local_employees
       (id, full_name, adminId, storeId, syncStatus, deletedAt)
     VALUES (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?)`,
    [
      "expired-employee",
      "Expired Employee",
      "admin-1",
      "store-1",
      "synced",
      expiredAt,
      "pending-employee",
      "Pending Employee",
      "admin-1",
      "store-1",
      "pending",
      expiredAt,
      "recent-employee",
      "Recent Employee",
      "admin-1",
      "store-1",
      "synced",
      recentAt,
    ],
  );

  const result = await purgeExpiredStaffRecords();
  assert.deepEqual(result, { staffAccounts: 1, employeeRecords: 1 });
  assert.equal(
    database.get("SELECT id FROM local_users WHERE email = ?", ["expired@example.test"]),
    undefined,
  );
  assert.ok(database.get("SELECT id FROM local_users WHERE email = ?", ["pending@example.test"]));
  assert.ok(database.get("SELECT id FROM local_users WHERE email = ?", ["recent@example.test"]));
  assert.equal(
    database.get("SELECT id FROM local_employees WHERE id = ?", ["expired-employee"]),
    undefined,
  );
  assert.ok(database.get("SELECT id FROM local_employees WHERE id = ?", ["pending-employee"]));
  assert.ok(database.get("SELECT id FROM local_employees WHERE id = ?", ["recent-employee"]));
});

test.after(() => {
  database.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
