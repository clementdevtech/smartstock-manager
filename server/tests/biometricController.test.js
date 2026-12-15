const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-biometric-"));
process.env.SMARTSTOCK_APP_DATA = appData;
delete process.env.DATABASE_URL;
delete process.env.SMARTSTOCK_DATABASE_URL;

const state = {
  defaultEnabled: false,
  overrides: new Map(),
  employees: [
    { id: "employee-1", name: "Alex", email: "alex@example.com" },
  ],
  statements: [],
};
const postgres = require("../config/db");

postgres.query = async (sql, params = []) => {
  const statement = sql.replace(/\s+/g, " ").trim();
  state.statements.push(statement);
  if (
    statement.startsWith("CREATE TABLE IF NOT EXISTS smartstock_employee_biometric_policy") ||
    statement.startsWith("CREATE TABLE IF NOT EXISTS smartstock_staff_access") ||
    statement.startsWith("ALTER TABLE smartstock_staff_access") ||
    statement.startsWith("CREATE INDEX IF NOT EXISTS idx_smartstock_staff_access_deleted_at") ||
    statement.startsWith("CREATE INDEX IF NOT EXISTS idx_smartstock_staff_access_tenant")
  ) {
    return { rows: [] };
  }
  if (statement.startsWith("SELECT COALESCE(employee.biometric_allowed")) {
    return {
      rows: [{
        allowed: state.overrides.has(params[2])
          ? state.overrides.get(params[2])
          : state.defaultEnabled,
      }],
    };
  }
  if (statement.startsWith("SELECT biometric_allowed")) {
    return {
      rows: state.defaultEnabled ? [{ biometric_allowed: true }] : [],
    };
  }
  if (statement.startsWith("SELECT u.id::text AS id, u.name, LOWER(u.email) AS email")) {
    return {
      rows: state.employees.map((employee) => ({
        ...employee,
        override: state.overrides.has(employee.email)
          ? state.overrides.get(employee.email)
          : null,
      })),
    };
  }
  throw new Error(`Unexpected PostgreSQL query: ${statement}`);
};

const client = {
  query: async (sql, params = []) => {
    const statement = sql.replace(/\s+/g, " ").trim();
    state.statements.push(statement);
    if (statement === "BEGIN" || statement === "COMMIT" || statement === "ROLLBACK") {
      return { rows: [] };
    }
    if (statement.startsWith("SELECT LOWER(u.email) AS email")) {
      return {
        rows: state.employees
          .filter((employee) => params[2].includes(employee.email))
          .map(({ email }) => ({ email })),
      };
    }
    if (statement.startsWith("INSERT INTO smartstock_employee_biometric_policy")) {
      if (statement.includes("VALUES ($1, $2, '', $3, $4)")) {
        state.defaultEnabled = params[2];
      }
      else state.overrides.set(params[2], params[3]);
      return { rows: [] };
    }
    if (statement.startsWith("DELETE FROM smartstock_employee_biometric_policy")) {
      state.overrides.delete(params[2]);
      return { rows: [] };
    }
    throw new Error(`Unexpected transaction query: ${statement}`);
  },
  release() {},
};
postgres.getPool = () => ({ connect: async () => client });

const {
  getEligibility,
  getPolicy,
  updatePolicy,
} = require("../controllers/biometricController");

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
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

function managerRequest(body = {}) {
  return {
    user: {
      id: "manager-1",
      adminId: "admin-1",
      storeId: "store-1",
      role: "store_manager",
    },
    body,
  };
}

test("employee eligibility inherits store default and honors an explicit denial", async () => {
  state.defaultEnabled = true;
  state.overrides.clear();

  const inherited = await invoke(getEligibility, {
    user: {
      id: "employee-1",
      email: "alex@example.com",
      adminId: "admin-1",
      storeId: "store-1",
      role: "employee",
    },
  });
  assert.deepEqual(inherited.body, { allowed: true });

  state.overrides.set("alex@example.com", false);
  const denied = await invoke(getEligibility, {
    user: {
      id: "employee-1",
      email: "alex@example.com",
      adminId: "admin-1",
      storeId: "store-1",
      role: "employee",
    },
  });
  assert.deepEqual(denied.body, { allowed: false });
});

test("manager can set the store default and per-employee overrides", async () => {
  state.defaultEnabled = false;
  state.overrides.clear();

  const saved = await invoke(updatePolicy, managerRequest({
    defaultEnabled: true,
    overrides: [
      { email: "alex@example.com", allowed: false },
      { email: "new@example.com", allowed: null },
    ],
  }));
  assert.equal(saved.statusCode, 400);
  assert.equal(state.defaultEnabled, false);
  assert.equal(state.statements.at(-1), "ROLLBACK");

  const valid = await invoke(updatePolicy, managerRequest({
    defaultEnabled: true,
    overrides: [{ email: "alex@example.com", allowed: false }],
  }));
  assert.equal(valid.statusCode, 200);
  assert.equal(state.defaultEnabled, true);
  assert.equal(state.overrides.get("alex@example.com"), false);

  const policy = await invoke(getPolicy, managerRequest());
  assert.equal(policy.body.defaultEnabled, true);
  assert.equal(policy.body.employees[0].override, false);

  const resetOverride = await invoke(updatePolicy, managerRequest({
    defaultEnabled: true,
    overrides: [{ email: "alex@example.com", allowed: null }],
  }));
  assert.equal(resetOverride.statusCode, 200);
  assert.equal(state.overrides.has("alex@example.com"), false);
});

test("employee accounts cannot manage store biometric policy", async () => {
  const denied = await invoke(getPolicy, {
    user: { role: "employee", adminId: "admin-1", storeId: "store-1" },
  });
  assert.equal(denied.statusCode, 403);
  assert.deepEqual(denied.body, { message: "Store manager access required" });
});

test.after(() => {
  require("../sqlite").raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
