const test = require("node:test");
const assert = require("node:assert/strict");
const database = require("../config/db");
const sqlite = require("../sqlite");
const storeDatabase = require("../services/storeDatabase");

const controllerPath = require.resolve("../controllers/settingsController");
const originalQuery = database.query;
const originalSqliteGet = sqlite.get;
const originalSqliteRun = sqlite.run;
const originalEnsurePreferences = storeDatabase.ensureControlStorePreferencesSchema;
const originalQueryForStore = storeDatabase.queryForStore;

function loadController(queryFn) {
  database.query = queryFn;
  delete require.cache[controllerPath];
  return require("../controllers/settingsController");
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

test("business settings lookup and creation are scoped to the authenticated store", async () => {
  const statements = [];
  sqlite.get = () => null;
  sqlite.run = () => {};
  const controller = loadController(async (sql, params = []) => {
    statements.push({ sql, params });
    if (sql.includes("SELECT *")) return { rows: [] };
    return { rows: [{ id: "settings-1", admin_id: "admin-1", store_id: "store-1" }] };
  });

  try {
    const res = await invoke(controller.getBusinessSettings, {
      user: { id: "admin-1", storeId: "store-1" },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.store_id, "store-1");
    assert.deepEqual(statements[1].params, ["admin-1", "store-1"]);
    assert.deepEqual(statements[2].params, ["admin-1", "store-1"]);
    assert.match(statements[1].sql, /WHERE admin_id = \$1 AND store_id = \$2/);
    assert.match(statements[0].sql, /ADD COLUMN IF NOT EXISTS receipt_footer TEXT/);
  } finally {
    database.query = originalQuery;
    sqlite.get = originalSqliteGet;
    sqlite.run = originalSqliteRun;
    delete require.cache[controllerPath];
  }
});

test("business settings updates constrain reads and writes to the authenticated store", async () => {
  const statements = [];
  sqlite.get = () => null;
  sqlite.run = () => {};
  const controller = loadController(async (sql, params = []) => {
    statements.push({ sql, params });
    if (sql.includes("SELECT id")) return { rows: [{ id: "settings-1" }] };
    if (sql.includes("UPDATE business_settings")) {
      return { rows: [{
        id: "settings-1",
        name: params[0],
        address: params[1],
        phone: params[2],
        email: params[3],
        logo_url: params[4],
        registration_number: params[5],
        tax_identification_number: params[6],
        tax_pin: params[7],
        receipt_footer: params[8],
        return_policy: params[9],
        thank_you_message: params[10],
        receipt_width: params[11],
        store_id: "store-1",
      }] };
    }
    return { rows: [{ id: "settings-1", name: "Shop", store_id: "store-1" }] };
  });

  try {
    const res = await invoke(controller.updateBusinessSettings, {
      user: { id: "admin-1", role: "admin", storeId: "store-1" },
      body: {
        name: "Shop",
        address: "Main Road",
        phone: "0700000000",
        email: "hello@shop.test",
        logoUrl: "https://shop.test/logo.png",
        registrationNumber: "REG-1",
        taxIdentificationNumber: "TIN-2",
        taxPin: "PIN-3",
        receiptFooter: "Keep your receipt",
        returnPolicy: "Returns within 7 days",
        thankYouMessage: "Thanks",
        receiptWidth: "80mm",
      },
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(statements[1].params, ["admin-1", "store-1"]);
    assert.deepEqual(statements[2].params, [
      "Shop", "Main Road", "0700000000", "hello@shop.test",
      "https://shop.test/logo.png", "REG-1", "TIN-2", "PIN-3",
      "Keep your receipt", "Returns within 7 days", "Thanks", "80mm",
      "settings-1", "admin-1", "store-1",
    ]);
    assert.match(statements[2].sql, /WHERE id = \$13 AND admin_id = \$14 AND store_id = \$15/);
    assert.equal(res.body.registrationNumber, "REG-1");
    assert.equal(res.body.receiptFooter, "Keep your receipt");
    assert.equal(res.body.receiptWidth, "80mm");
  } finally {
    database.query = originalQuery;
    sqlite.get = originalSqliteGet;
    sqlite.run = originalSqliteRun;
    delete require.cache[controllerPath];
  }
});

test("business settings reject requests without a store or with malformed fields", async () => {
  const statements = [];
  sqlite.get = () => null;
  sqlite.run = () => {};
  const controller = loadController(async (...args) => {
    statements.push(args);
    return { rows: [] };
  });

  try {
    const missingStore = await invoke(controller.getBusinessSettings, {
      user: { id: "admin-1" },
    });
    const invalidEmail = await invoke(controller.updateBusinessSettings, {
      user: { id: "admin-1", role: "admin", storeId: "store-1" },
      body: { name: "Shop", address: "", phone: "", email: "not-an-email" },
    });
    const invalidReceiptWidth = await invoke(controller.updateBusinessSettings, {
      user: { id: "admin-1", role: "admin", storeId: "store-1" },
      body: { name: "Shop", address: "", phone: "", email: "", receiptWidth: "120mm" },
    });

    assert.equal(missingStore.statusCode, 400);
    assert.equal(invalidEmail.statusCode, 400);
    assert.equal(invalidReceiptWidth.statusCode, 400);
    assert.equal(statements.length, 0);
  } finally {
    database.query = originalQuery;
    sqlite.get = originalSqliteGet;
    sqlite.run = originalSqliteRun;
    delete require.cache[controllerPath];
  }
});

test("business receipt settings are admin-only and reject non-HTTPS logos", async () => {
  const statements = [];
  sqlite.get = () => null;
  sqlite.run = () => {};
  const controller = loadController(async (...args) => {
    statements.push(args);
    return { rows: [] };
  });

  try {
    const forbidden = await invoke(controller.updateBusinessSettings, {
      user: { id: "staff-1", role: "employee", storeId: "store-1" },
      body: { name: "Shop", address: "", phone: "", email: "" },
    });
    const invalidLogo = await invoke(controller.updateBusinessSettings, {
      user: { id: "admin-1", role: "admin", storeId: "store-1" },
      body: { name: "Shop", address: "", phone: "", email: "", logoUrl: "http://example.test/logo.png" },
    });

    assert.equal(forbidden.statusCode, 403);
    assert.equal(invalidLogo.statusCode, 400);
    assert.equal(statements.length, 0);
  } finally {
    database.query = originalQuery;
    sqlite.get = originalSqliteGet;
    sqlite.run = originalSqliteRun;
    delete require.cache[controllerPath];
  }
});

test("business type is stored per authenticated store and validates supported types", async () => {
  const statements = [];
  let localPreference = null;
  sqlite.get = () => localPreference;
  sqlite.run = (_sql, params) => {
    localPreference = {
      businessType: params[2],
      syncStatus: params[3],
    };
  };
  storeDatabase.ensureControlStorePreferencesSchema = async () => {};
  storeDatabase.queryForStore = async (adminId, storeId, sql, params) => {
    statements.push({ adminId, storeId, sql, params });
    if (sql.includes("SELECT business_type")) {
      return { rows: [{ business_type: "pharmacy" }] };
    }
    return { rows: [] };
  };
  const controller = loadController(originalQuery);

  try {
    const fetched = await invoke(controller.getStoreBusinessType, {
      user: { id: "admin-1", role: "admin", storeId: "store-1" },
    });
    assert.deepEqual(fetched.body, { businessType: "pharmacy", syncPending: false });
    assert.equal(statements[0].adminId, "admin-1");
    assert.equal(statements[0].storeId, "store-1");

    const updated = await invoke(controller.updateStoreBusinessType, {
      user: { id: "admin-1", role: "admin", storeId: "store-1" },
      body: { businessType: "restaurant" },
    });
    assert.deepEqual(updated.body, { businessType: "restaurant", syncPending: false });
    assert.deepEqual(localPreference, { businessType: "restaurant", syncStatus: "synced" });
    assert.equal(statements.at(-1).params[2], "restaurant");

    const invalid = await invoke(controller.updateStoreBusinessType, {
      user: { id: "admin-1", role: "admin", storeId: "store-1" },
      body: { businessType: "unknown" },
    });
    assert.equal(invalid.statusCode, 400);
    assert.equal(statements.length, 2);
  } finally {
    database.query = originalQuery;
    sqlite.get = originalSqliteGet;
    sqlite.run = originalSqliteRun;
    storeDatabase.ensureControlStorePreferencesSchema = originalEnsurePreferences;
    storeDatabase.queryForStore = originalQueryForStore;
    delete require.cache[controllerPath];
  }
});

test("business type changes are admin-only and retained locally while the database is unavailable", async () => {
  let localPreference = null;
  sqlite.get = () => localPreference;
  sqlite.run = (_sql, params) => {
    localPreference = {
      businessType: params[2],
      syncStatus: params[3],
    };
  };
  storeDatabase.ensureControlStorePreferencesSchema = async () => {
    throw new Error("PostgreSQL not initialized");
  };
  const controller = loadController(originalQuery);

  try {
    const forbidden = await invoke(controller.updateStoreBusinessType, {
      user: { id: "staff-1", role: "employee", storeId: "store-1" },
      body: { businessType: "hardware" },
    });
    assert.equal(forbidden.statusCode, 403);
    assert.equal(localPreference, null);

    const saved = await invoke(controller.updateStoreBusinessType, {
      user: { id: "admin-1", role: "admin", storeId: "store-1" },
      body: { businessType: "hardware" },
    });
    assert.deepEqual(saved.body, { businessType: "hardware", syncPending: true });
    assert.deepEqual(localPreference, { businessType: "hardware", syncStatus: "pending" });
  } finally {
    database.query = originalQuery;
    sqlite.get = originalSqliteGet;
    sqlite.run = originalSqliteRun;
    storeDatabase.ensureControlStorePreferencesSchema = originalEnsurePreferences;
    storeDatabase.queryForStore = originalQueryForStore;
    delete require.cache[controllerPath];
  }
});

test.after(() => {
  database.query = originalQuery;
  sqlite.get = originalSqliteGet;
  sqlite.run = originalSqliteRun;
  storeDatabase.ensureControlStorePreferencesSchema = originalEnsurePreferences;
  storeDatabase.queryForStore = originalQueryForStore;
});
