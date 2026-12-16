"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-user-routes-"));
process.env.SMARTSTOCK_APP_DATA = appData;
process.env.JWT_SECRET = "user-routes-test-secret";

const router = require("../routes/userRoutes");
const auth = require("../controllers/authController");
const userController = require("../controllers/userController");

function getPostRoute(path) {
  return router.stack.find((layer) =>
    layer.route?.path === path && layer.route.methods.post
  )?.route;
}

test("legacy user auth routes use the role-aware auth handlers", () => {
  const registerRoute = getPostRoute("/register");
  const loginRoute = getPostRoute("/login");

  assert.ok(registerRoute);
  assert.ok(loginRoute);
  assert.equal(registerRoute.stack.at(-1).handle, auth.register);
  assert.equal(loginRoute.stack.at(-1).handle, auth.loginUser);
  assert.equal(loginRoute.stack.length, 2);
  assert.equal(userController.registerUser, undefined);
  assert.equal(userController.loginUser, undefined);
});

test.after(() => {
  require("../sqlite").raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
