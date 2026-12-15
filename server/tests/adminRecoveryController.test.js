"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const database = require("../config/db");

const originalQuery = database.query;
const state = {
  admin: {
    adminId: "admin-1",
    name: "Store Admin",
    email: "admin@example.test",
    deletedAt: null,
  },
  statements: [],
};
database.query = async (text, params = []) => {
  const sql = text.replace(/\s+/g, " ").trim();
  state.statements.push(sql);

  if (sql.startsWith("ALTER TABLE users") || sql.startsWith("CREATE INDEX IF NOT EXISTS idx_users_deleted_admins")) {
    return { rowCount: 0, rows: [] };
  }
  if (sql.startsWith("UPDATE users SET deleted_at = NOW()")) {
    if (params[0] !== state.admin.adminId || state.admin.deletedAt) {
      return { rowCount: 0, rows: [] };
    }
    state.admin.deletedAt = new Date();
    return {
      rowCount: 1,
      rows: [{ ...state.admin, deletedAt: state.admin.deletedAt }],
    };
  }
  if (sql.startsWith("SELECT id::text AS \"adminId\"")) {
    const activeForRecovery = state.admin.deletedAt &&
      Date.now() - new Date(state.admin.deletedAt).getTime() < 30 * 24 * 60 * 60 * 1000;
    return { rowCount: activeForRecovery ? 1 : 0, rows: activeForRecovery ? [{ ...state.admin }] : [] };
  }
  if (sql.startsWith("UPDATE users SET deleted_at = NULL")) {
    if (
      params[0] !== state.admin.adminId ||
      !state.admin.deletedAt ||
      Date.now() - new Date(state.admin.deletedAt).getTime() >= 30 * 24 * 60 * 60 * 1000
    ) {
      return { rowCount: 0, rows: [] };
    }
    state.admin.deletedAt = null;
    return { rowCount: 1, rows: [{ ...state.admin }] };
  }
  throw new Error(`Unexpected admin recovery query: ${sql}`);
};

const {
  deleteAdminAccount,
  listDeletedAdmins,
  restoreDeletedAdmin,
} = require("../controllers/adminRecoveryController");

function invoke(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        resolve(this);
      },
    };
    Promise.resolve(handler(req, res, reject)).catch(reject);
  });
}

test("admin deletion is recoverable for 30 days and preserves stores", async () => {
  const deleted = await invoke(deleteAdminAccount, {
    params: { adminId: "admin-1" },
    user: { id: "superadmin-1" },
  });
  assert.equal(deleted.statusCode, 200);
  assert.equal(deleted.body.storesRetained, true);
  assert.ok(deleted.body.admin.purgeAt);

  const listed = await invoke(listDeletedAdmins, {});
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.body.admins[0].adminId, "admin-1");

  const restored = await invoke(restoreDeletedAdmin, {
    body: { adminId: "admin-1" },
  });
  assert.equal(restored.statusCode, 200);
  assert.equal(restored.body.admin.adminId, "admin-1");
  assert.equal(state.admin.deletedAt, null);

  state.admin.deletedAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  const expired = await invoke(restoreDeletedAdmin, {
    body: { adminId: "admin-1" },
  });
  assert.equal(expired.statusCode, 410);
  assert.equal(state.statements.some((sql) => /DELETE FROM (stores|smartstock_.*database_configs)/i.test(sql)), false);
});

test.after(() => {
  database.query = originalQuery;
});
