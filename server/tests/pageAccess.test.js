const test = require("node:test");
const assert = require("node:assert/strict");
const { requirePageAccess } = require("../middleware/pageAccess");

function checkAccess(req) {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
    },
  };
  let nextCalled = false;
  requirePageAccess(req, res, () => {
    nextCalled = true;
  });
  return { res, nextCalled };
}

test("staff API permissions allow assigned pages and block unassigned page APIs", () => {
  const allowed = checkAccess({
    baseUrl: "/api/sales",
    path: "/",
    method: "POST",
    user: { role: "employee", permissions: ["pos"] },
  });
  const denied = checkAccess({
    baseUrl: "/api/items",
    path: "/",
    method: "POST",
    user: { role: "employee", permissions: ["pos"] },
  });

  assert.equal(allowed.nextCalled, true);
  assert.equal(denied.nextCalled, false);
  assert.equal(denied.res.statusCode, 403);
});

test("existing local users without explicit permissions retain point-of-sale access", () => {
  const access = checkAccess({
    baseUrl: "/api/customers",
    path: "/",
    method: "GET",
    user: { role: "user", permissions: [] },
  });
  assert.equal(access.nextCalled, true);
});

test("staff with store-page access can read business type but cannot change settings", () => {
  const readBusinessType = checkAccess({
    baseUrl: "/api/settings",
    path: "/business-type",
    method: "GET",
    user: { role: "employee", permissions: ["pos"] },
  });
  const updateBusinessType = checkAccess({
    baseUrl: "/api/settings",
    path: "/business-type",
    method: "PUT",
    user: { role: "employee", permissions: ["pos"] },
  });

  assert.equal(readBusinessType.nextCalled, true);
  assert.equal(updateBusinessType.nextCalled, false);
  assert.equal(updateBusinessType.res.statusCode, 403);
});

test("staff without a mapped page permission cannot access unclassified APIs", () => {
  const denied = checkAccess({
    baseUrl: "/api/admin",
    path: "/users",
    method: "GET",
    user: { role: "store_manager", permissions: ["dashboard"] },
  });
  const accountRoute = checkAccess({
    baseUrl: "/api/auth",
    path: "/me",
    method: "GET",
    user: { role: "employee", permissions: ["pos"] },
  });
  const storeSetupRoute = checkAccess({
    baseUrl: "/api/auth",
    path: "/store-setup",
    method: "GET",
    user: { role: "employee", permissions: ["pos"] },
  });
  const biometricEligibility = checkAccess({
    baseUrl: "/api/auth",
    path: "/biometric-eligibility",
    method: "GET",
    user: { role: "employee", permissions: ["pos"] },
  });
  const managerPolicy = checkAccess({
    baseUrl: "/api/auth",
    path: "/employee-biometric-policy",
    method: "PUT",
    user: { role: "store_manager", permissions: ["dashboard"] },
  });

  assert.equal(denied.nextCalled, false);
  assert.equal(denied.res.statusCode, 403);
  assert.equal(accountRoute.nextCalled, true);
  assert.equal(storeSetupRoute.nextCalled, true);
  assert.equal(biometricEligibility.nextCalled, true);
  assert.equal(managerPolicy.nextCalled, true);
});

test("superadmins reach super-admin route guards but not store workspace APIs", () => {
  const superAdminRoute = checkAccess({
    baseUrl: "/api/super-admin",
    path: "/product-keys",
    method: "GET",
    user: { role: "superadmin", permissions: [] },
  });
  const storeSettingsRoute = checkAccess({
    baseUrl: "/api/settings",
    path: "/",
    method: "GET",
    user: { role: "superadmin", permissions: [] },
  });
  const biometricEligibility = checkAccess({
    baseUrl: "/api/auth",
    path: "/biometric-eligibility",
    method: "GET",
    user: { role: "superadmin", permissions: [] },
  });

  assert.equal(superAdminRoute.nextCalled, true);
  assert.equal(storeSettingsRoute.nextCalled, false);
  assert.equal(storeSettingsRoute.res.statusCode, 403);
  assert.equal(biometricEligibility.nextCalled, true);
});
