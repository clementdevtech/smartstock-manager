const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-offline-login-"));
process.env.SMARTSTOCK_APP_DATA = appData;
process.env.JWT_SECRET = "offline-login-test-secret";
process.env.ELECTRON_RUN = "true";
delete process.env.DATABASE_URL;
delete process.env.SMARTSTOCK_DATABASE_URL;

const db = require("../sqlite");
const { loginUser } = require("../controllers/authController");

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

test.before(async () => {
  const password = await bcrypt.hash("correct-password", 4);
  db.run(
    `INSERT INTO local_users (email, password, role, storeName)
     VALUES (?, ?, 'user', ?)`,
    ["cashier@example.com", password, "Test Store"]
  );
  db.run(
    `INSERT INTO local_users (email, password, role, name, staffRole, storeId, adminId)
     VALUES (?, ?, 'user', ?, 'store_manager', ?, ?)`,
    [
      "manager@example.com",
      password,
      "Store Manager",
      "store-1",
      "admin-1",
    ],
  );
});

test("local user can log in when PostgreSQL is unavailable", async () => {
  const res = createResponse();

  await loginUser(
    { body: { email: "  CASHIER@example.com ", password: "correct-password" } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.user.email, "cashier@example.com");
  assert.equal(res.body.role, "user");
  assert.ok(res.body.token);
  const claims = jwt.verify(res.body.token, process.env.JWT_SECRET);
  assert.equal(claims.exp - claims.iat, 24 * 60 * 60);
});

test("offline login still rejects an incorrect password", async () => {
  const res = createResponse();

  await loginUser(
    { body: { email: "cashier@example.com", password: "incorrect-password" } },
    res
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.message, "Invalid email or password");
});

test("admin login is unavailable without PostgreSQL when no local employee exists", async () => {
  const res = createResponse();
  const diagnostics = [];
  const originalConsoleWarn = console.warn;
  console.warn = (...args) => diagnostics.push(args);

  try {
    await loginUser(
      {
        requestId: "test-request-id",
        body: { email: "admin-only@example.com", password: "correct-password" },
      },
      res
    );
  } finally {
    console.warn = originalConsoleWarn;
  }

  assert.equal(res.statusCode, 503);
  assert.match(res.body.message, /PostgreSQL authentication is unavailable/i);
  assert.equal(diagnostics[0][0], "Production diagnostic");
  assert.equal(diagnostics[0][1].requestId, "test-request-id");
  assert.equal(diagnostics[0][1].event, "auth_admin_lookup_failed");
  assert.equal(diagnostics[0][1].controlPostgres.connected, false);
  assert.doesNotMatch(JSON.stringify(diagnostics), /admin-only@example\.com|correct-password/);
});

test("manager credentials cached in SQLite cannot authenticate without the admin PostgreSQL", async () => {
  const res = createResponse();

  await loginUser(
    { body: { email: "manager@example.com", password: "correct-password" } },
    res
  );

  assert.equal(res.statusCode, 503);
  assert.match(res.body.message, /manager sign-in requires.*PostgreSQL/i);
});

test.after(() => {
  db.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
