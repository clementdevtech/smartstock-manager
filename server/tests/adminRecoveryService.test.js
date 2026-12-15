"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { purgeExpiredAdminAccounts } = require("../services/adminRecoveryService");

test("expired admin accounts are anonymized while store ownership remains intact", async () => {
  const statements = [];
  const admin = {
    id: "admin-1",
    email: "former-admin@example.test",
    name: "Former Admin",
    role: "admin",
  };
  const queryFn = async (text, params = []) => {
    const sql = text.replace(/\s+/g, " ").trim();
    statements.push({ sql, params });
    if (sql.startsWith("ALTER TABLE users") || sql.startsWith("CREATE INDEX IF NOT EXISTS")) {
      return { rowCount: 0, rows: [] };
    }
    if (sql.startsWith("SELECT id::text AS id, email")) {
      return { rowCount: 1, rows: [{ id: admin.id, email: admin.email }] };
    }
    throw new Error(`Unexpected admin purge query: ${sql}`);
  };
  const client = {
    async query(text, params = []) {
      const sql = text.replace(/\s+/g, " ").trim();
      statements.push({ sql, params });
      if (sql.startsWith("SELECT id::text AS id, email")) {
        return { rowCount: 1, rows: [{ id: admin.id, email: admin.email }] };
      }
      if (sql.startsWith("UPDATE users SET email =")) {
        [admin.email, admin.password, admin.id] = params;
        admin.name = "Deleted administrator";
        admin.phone = null;
        return { rowCount: 1, rows: [{ id: admin.id }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };

  const purged = await purgeExpiredAdminAccounts({
    queryFn,
    getPoolFn: () => ({ connect: async () => client }),
  });

  assert.equal(purged, 1);
  assert.match(admin.email, /^deleted-admin-[a-f0-9]{64}@invalid\.local$/);
  assert.equal(admin.name, "Deleted administrator");
  assert.equal(admin.phone, null);
  assert.ok(admin.password);
  assert.ok(statements.some(({ sql }) => sql.startsWith("DELETE FROM licensed_users")));
  assert.ok(statements.some(({ sql }) => sql.startsWith("UPDATE product_keys")));
  assert.ok(!statements.some(({ sql }) => sql.startsWith("DELETE FROM users")));
  assert.ok(!statements.some(({ sql }) => sql.startsWith("DELETE FROM stores")));
  assert.ok(statements.some(({ sql }) => sql === "COMMIT"));
});
