const test = require("node:test");
const assert = require("node:assert/strict");
const { requireSuperAdmin } = require("../middleware/superAdminMiddleware");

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

test("superadmin middleware requires the role to be verified by PostgreSQL", () => {
  for (const user of [
    { role: "admin", authSource: "postgres" },
    { role: "superadmin", authSource: "token" },
  ]) {
    const res = createResponse();
    let passed = false;

    requireSuperAdmin({ user }, res, () => {
      passed = true;
    });

    assert.equal(passed, false);
    assert.equal(res.statusCode, user.role === "superadmin" ? 503 : 403);
  }

  const res = createResponse();
  let passed = false;
  requireSuperAdmin(
    { user: { role: "superadmin", authSource: "postgres" } },
    res,
    () => {
      passed = true;
    }
  );
  assert.equal(passed, true);
});
