"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { rootCertificates } = require("node:tls");
const database = require("../config/db");
const storeDatabase = require("../services/storeDatabase");
const { encryptSecret, decryptSecret } = require("../utils/secretVault");
const adminRoutes = require("../routes/adminRoutes");

const controllerPath = require.resolve("../controllers/adminDatabaseController");
const originalQuery = database.query;
const originalCreatePool = storeDatabase.createVerifiedPool;
const originalInitializeSchema = storeDatabase.initializeStoreSchema;
const originalInvalidatePools = storeDatabase.invalidateAdminPools;
const originalEncryptionKey = process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;
const testCaCertificate = rootCertificates.find((certificate) => {
  const parsed = new crypto.X509Certificate(certificate);
  const now = Date.now();
  return parsed.ca &&
    Date.parse(parsed.validFrom) <= now &&
    Date.parse(parsed.validTo) >= now;
});

function loadController() {
  delete require.cache[controllerPath];
  return require("../controllers/adminDatabaseController");
}

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

async function invoke(handler, req) {
  const res = createResponse();
  let nextError;
  await handler(req, res, (error) => {
    nextError = error;
  });
  if (nextError) throw nextError;
  return res;
}

test("admin database status is scoped to the authenticated admin and returns no secrets", async () => {
  const statements = [];
  database.query = async (sql, params = []) => {
    statements.push({ sql, params });
    if (sql.includes("SELECT schema_version")) {
      return {
        rows: [{
          schema_version: "004_inventory_options_and_preferences",
          updated_at: "2026-12-05T00:00:00.000Z",
          ciphertext: "must-not-be-selected",
        }],
      };
    }
    return { rows: [] };
  };
  const controller = loadController();

  try {
    const res = await invoke(controller.getAdminDatabaseConfig, {
      user: { id: "admin-1", role: "admin", storeId: "store-2" },
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {
      configured: true,
      schemaVersion: "004_inventory_options_and_preferences",
      updatedAt: "2026-12-05T00:00:00.000Z",
    });
    const select = statements.find(({ sql }) => sql.includes("SELECT schema_version"));
    assert.deepEqual(select.params, ["admin-1"]);
    assert.doesNotMatch(JSON.stringify(res.body), /must-not-be-selected|ciphertext/i);
  } finally {
    database.query = originalQuery;
    delete require.cache[controllerPath];
  }
});

test("admin database save verifies, migrates, encrypts URL and CA, and invalidates that admin's pools", async () => {
  const statements = [];
  const connectionString = "postgresql://tenant-user:tenant-password@db.example.test:5432/tenantdb";
  const caCertificate = testCaCertificate;
  const key = crypto.randomBytes(32).toString("base64");
  let verifiedConnection;
  let invalidatedAdmin;
  let initialized = false;
  let closed = false;
  process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = key;
  database.query = async (sql, params = []) => {
    statements.push({ sql, params });
    return { rows: [] };
  };
  storeDatabase.createVerifiedPool = async (url, ca) => {
    verifiedConnection = { url, ca };
    return {
      async query(sql) {
        assert.equal(sql, "SELECT 1");
        return { rows: [{ "?column?": 1 }] };
      },
      async end() {
        closed = true;
      },
    };
  };
  storeDatabase.initializeStoreSchema = async () => {
    initialized = true;
  };
  storeDatabase.invalidateAdminPools = async (adminId) => {
    invalidatedAdmin = adminId;
  };
  const controller = loadController();

  try {
    const res = await invoke(controller.saveAdminDatabaseConfig, {
      user: { id: "admin-1", role: "admin" },
      body: { adminId: "admin-2", connectionString, caCertificate },
    });

    const insert = statements.find(({ sql }) =>
      sql.includes("INSERT INTO smartstock_admin_database_configs")
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.configured, true);
    assert.equal(res.body.schemaVersion, "013_stock_count_sessions");
    assert.deepEqual(verifiedConnection, {
      url: connectionString,
      ca: `${caCertificate.trim()}\n`,
    });
    assert.equal(initialized, true);
    assert.equal(closed, true);
    assert.equal(invalidatedAdmin, "admin-1");
    assert.ok(insert);
    assert.deepEqual(insert.params.slice(0, 1), ["admin-1"]);
    assert.deepEqual(
      JSON.parse(decryptSecret({
        ciphertext: insert.params[1],
        iv: insert.params[2],
        authTag: insert.params[3],
      })),
      { connectionString, caCertificate: `${caCertificate.trim()}\n` },
    );
    assert.doesNotMatch(JSON.stringify(res.body), /tenant-password|db\.example\.test/i);
  } finally {
    database.query = originalQuery;
    storeDatabase.createVerifiedPool = originalCreatePool;
    storeDatabase.initializeStoreSchema = originalInitializeSchema;
    storeDatabase.invalidateAdminPools = originalInvalidatePools;
    if (originalEncryptionKey === undefined) delete process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;
    else process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = originalEncryptionKey;
    delete require.cache[controllerPath];
  }
});

test("admin database verification logs a safe diagnostic without connection details", async () => {
  const originalConsoleError = console.error;
  const connectionString = "postgresql://tenant-user:tenant-password@db.example.test:5432/tenantdb";
  let diagnostic;
  database.query = async () => ({ rows: [] });
  storeDatabase.createVerifiedPool = async () => {
    throw Object.assign(new Error(`connection failed for ${connectionString}`), {
      code: "28P01",
    });
  };
  console.error = (...args) => {
    diagnostic = args;
  };
  const controller = loadController();

  try {
    const response = await invoke(controller.saveAdminDatabaseConfig, {
      requestId: "test-request-id",
      user: { id: "admin-1", role: "admin" },
      body: { connectionString },
    });

    assert.equal(response.statusCode, 400);
    assert.match(response.body.message, /Could not verify or provision this database/);
    assert.deepEqual(diagnostic, [
      "Admin database verification failed",
      {
        requestId: "test-request-id",
        stage: "connection",
        code: "28P01",
        message: "connection failed for [redacted]",
      },
    ]);
    assert.doesNotMatch(JSON.stringify(diagnostic), /tenant-password|tenant-user|db\.example\.test|tenantdb/i);
  } finally {
    database.query = originalQuery;
    storeDatabase.createVerifiedPool = originalCreatePool;
    console.error = originalConsoleError;
    delete require.cache[controllerPath];
  }
});

test("stored database profile decryption failures log a safe diagnostic", async () => {
  const originalConsoleWarn = console.warn;
  const originalKey = process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;
  const oldKey = crypto.randomBytes(32).toString("base64");
  const connectionString = "postgresql://tenant-user:tenant-password@db.example.test:5432/tenantdb";
  process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = oldKey;
  const encrypted = encryptSecret(JSON.stringify({ connectionString }));
  process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
  database.query = async (sql) => ({
    rows: sql.includes("FROM smartstock_admin_database_configs")
      ? [{
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          auth_tag: encrypted.authTag,
        }]
      : [],
  });
  let diagnostic;
  console.warn = (...args) => {
    diagnostic = args;
  };
  const controller = loadController();

  try {
    const response = await invoke(controller.saveAdminDatabaseConfig, {
      requestId: "test-request-id",
      user: { id: "admin-1", role: "admin" },
      body: { connectionString },
    });

    assert.equal(response.statusCode, 503);
    assert.equal(diagnostic[0], "Production diagnostic");
    assert.equal(diagnostic[1].requestId, "test-request-id");
    assert.equal(diagnostic[1].event, "admin_database_config_decryption_failed");
    assert.doesNotMatch(JSON.stringify(diagnostic), /tenant-password|db\.example\.test|tenantdb/i);
  } finally {
    database.query = originalQuery;
    console.warn = originalConsoleWarn;
    if (originalKey === undefined) delete process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;
    else process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = originalKey;
    delete require.cache[controllerPath];
  }
});

test("admin database credential rotation preserves the previously saved CA when omitted", async () => {
  const key = crypto.randomBytes(32).toString("base64");
  const connectionString = "postgresql://tenant-user:tenant-password@db.example.test:5432/tenantdb";
  const caCertificate = testCaCertificate;
  process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = key;
  const stored = encryptSecret(JSON.stringify({ connectionString, caCertificate }));
  let verifiedCa;
  database.query = async (sql) => ({
    rows: sql.includes("FROM smartstock_admin_database_configs")
      ? [{
          ciphertext: stored.ciphertext,
          iv: stored.iv,
          auth_tag: stored.authTag,
        }]
      : [],
  });
  storeDatabase.createVerifiedPool = async (_url, ca) => {
    verifiedCa = ca;
    return {
      async query() { return { rows: [] }; },
      async end() {},
    };
  };
  storeDatabase.initializeStoreSchema = async () => {};
  storeDatabase.invalidateAdminPools = async () => {};
  const controller = loadController();

  try {
    const response = await invoke(controller.saveAdminDatabaseConfig, {
      user: { id: "admin-1", role: "admin" },
      body: { connectionString },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(verifiedCa, `${caCertificate.trim()}\n`);
  } finally {
    database.query = originalQuery;
    storeDatabase.createVerifiedPool = originalCreatePool;
    storeDatabase.initializeStoreSchema = originalInitializeSchema;
    storeDatabase.invalidateAdminPools = originalInvalidatePools;
    if (originalEncryptionKey === undefined) delete process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;
    else process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = originalEncryptionKey;
    delete require.cache[controllerPath];
  }
});

test("admin database save rejects private keys before connecting", async () => {
  const originalQueryForTest = database.query;
  let poolCreated = false;
  database.query = async () => ({ rows: [] });
  storeDatabase.createVerifiedPool = async () => {
    poolCreated = true;
    throw new Error("should not be called");
  };
  const controller = loadController();

  try {
    const res = await invoke(controller.saveAdminDatabaseConfig, {
      user: { id: "admin-1", role: "admin" },
      body: {
        connectionString: "postgresql://tenant-user@db.example.test:5432/tenantdb",
        caCertificate: "-----BEGIN PRIVATE KEY-----\nnot-a-ca\n-----END PRIVATE KEY-----",
      },
    });

    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /Private keys cannot be used/);
    assert.equal(poolCreated, false);
  } finally {
    database.query = originalQueryForTest;
    storeDatabase.createVerifiedPool = originalCreatePool;
    delete require.cache[controllerPath];
  }
});

test("admin database save refuses to replace existing per-store database profiles", async () => {
  let poolCreated = false;
  database.query = async (sql) => ({
    rows: sql.includes("SELECT EXISTS") && sql.includes("smartstock_tenant_database_configs")
      ? [{ configured: true }]
      : [],
  });
  storeDatabase.createVerifiedPool = async () => {
    poolCreated = true;
    throw new Error("should not be called");
  };
  const controller = loadController();

  try {
    const res = await invoke(controller.saveAdminDatabaseConfig, {
      user: { id: "admin-1", role: "admin" },
      body: {
        connectionString: "postgresql://tenant-user@db.example.test:5432/tenantdb",
      },
    });

    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /existing per-store databases/i);
    assert.equal(poolCreated, false);
  } finally {
    database.query = originalQuery;
    storeDatabase.createVerifiedPool = originalCreatePool;
    delete require.cache[controllerPath];
  }
});

test("admin database save refuses to route existing control-database store data away", async () => {
  let poolCreated = false;
  database.query = async (sql, params = []) => {
    if (sql.includes("SELECT EXISTS") && sql.includes("smartstock_tenant_database_configs")) {
      return { rows: [{ configured: false }] };
    }
    if (sql.includes("to_regclass")) {
      return { rows: [{ table_name: params[0] === "public.items" ? "items" : null }] };
    }
    if (sql.includes("FROM public.items")) return { rows: [{ has_data: true }] };
    return { rows: [] };
  };
  storeDatabase.createVerifiedPool = async () => {
    poolCreated = true;
    throw new Error("should not be called");
  };
  const controller = loadController();

  try {
    const res = await invoke(controller.saveAdminDatabaseConfig, {
      user: { id: "admin-1", role: "admin" },
      body: {
        connectionString: "postgresql://tenant-user@db.example.test:5432/tenantdb",
      },
    });

    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /existing store data in the control database/i);
    assert.equal(poolCreated, false);
  } finally {
    database.query = originalQuery;
    storeDatabase.createVerifiedPool = originalCreatePool;
    delete require.cache[controllerPath];
  }
});

test("admin database URL changes require an explicit data migration", async () => {
  const key = crypto.randomBytes(32).toString("base64");
  process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = key;
  const existing = encryptSecret(JSON.stringify({
    connectionString: "postgresql://old-user:old-password@old.example.test:5432/tenantdb",
    caCertificate: null,
  }));
  let poolCreated = false;
  database.query = async (sql) => ({
    rows: sql.includes("FROM smartstock_admin_database_configs")
      ? [{
          ciphertext: existing.ciphertext,
          iv: existing.iv,
          auth_tag: existing.authTag,
        }]
      : [],
  });
  storeDatabase.createVerifiedPool = async () => {
    poolCreated = true;
    throw new Error("should not be called");
  };
  const controller = loadController();

  try {
    const res = await invoke(controller.saveAdminDatabaseConfig, {
      user: { id: "admin-1", role: "admin" },
      body: {
        connectionString: "postgresql://new-user@new.example.test:5432/tenantdb",
      },
    });

    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /requires a data migration/i);
    assert.equal(poolCreated, false);
  } finally {
    database.query = originalQuery;
    storeDatabase.createVerifiedPool = originalCreatePool;
    if (originalEncryptionKey === undefined) delete process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;
    else process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = originalEncryptionKey;
    delete require.cache[controllerPath];
  }
});

test("superadmin can remove an admin-wide database profile without returning credentials", async () => {
  const statements = [];
  let invalidatedAdmin;
  database.query = async (sql, params = []) => {
    statements.push({ sql, params });
    if (sql.includes("DELETE FROM smartstock_admin_database_configs")) {
      return { rowCount: 1, rows: [{ admin_id: params[0] }] };
    }
    return { rows: [] };
  };
  storeDatabase.invalidateAdminPools = async (adminId) => {
    invalidatedAdmin = adminId;
  };
  const controller = loadController();

  try {
    const response = await invoke(controller.deleteAdminDatabaseConfig, {
      user: { id: "super-1", role: "superadmin" },
      params: { adminId: "admin-1" },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, {
      success: true,
      adminId: "admin-1",
      configured: false,
    });
    assert.equal(invalidatedAdmin, "admin-1");
    assert.ok(statements.some(({ sql, params }) =>
      sql.includes("DELETE FROM smartstock_admin_database_configs") &&
      params[0] === "admin-1"
    ));
    assert.doesNotMatch(JSON.stringify(response.body), /connection|password|ciphertext/i);
  } finally {
    database.query = originalQuery;
    storeDatabase.invalidateAdminPools = originalInvalidatePools;
    delete require.cache[controllerPath];
  }
});

test("admin database endpoints require the store-admin guard", () => {
  const getRoute = adminRoutes.stack.find((layer) =>
    layer.route && layer.route.path === "/database" && layer.route.methods.get
  );
  const putRoute = adminRoutes.stack.find((layer) =>
    layer.route && layer.route.path === "/database" && layer.route.methods.put
  );
  assert.ok(getRoute);
  assert.ok(putRoute);
  assert.ok(getRoute.route.stack.some((layer) => layer.name === "requireStoreAdmin"));
  assert.ok(putRoute.route.stack.some((layer) => layer.name === "requireStoreAdmin"));
});
