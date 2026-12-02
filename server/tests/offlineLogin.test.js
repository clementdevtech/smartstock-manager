const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const bcrypt = require("bcryptjs");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-offline-login-"));
process.env.SMARTSTOCK_APP_DATA = appData;
process.env.JWT_SECRET = "offline-login-test-secret";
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
});

test("offline login still rejects an incorrect password", async () => {
  const res = createResponse();

  await loginUser(
    { body: { email: "cashier@example.com", password: "incorrect-password" } },
    res
  );

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, "Invalid credentials");
});

test.after(() => {
  db.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
