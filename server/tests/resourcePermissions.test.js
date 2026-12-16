"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePermissions } = require("../utils/staffAccess");
const { requiredPermissions } = require("../middleware/pageAccess");

test("resource permissions are accepted as granular staff permissions", () => {
  assert.deepEqual(
    parsePermissions(["resources", "resource.inventory_reports.view", "resource.inventory_reports.download"]),
    ["resources", "resource.inventory_reports.view", "resource.inventory_reports.download"],
  );
});

test("resource API requires the Resource Centre page permission", () => {
  const permission = requiredPermissions({
    baseUrl: "/api/resources",
    path: "/reports/current-stock",
    method: "GET",
  });
  assert.deepEqual(permission, ["resources"]);
});

test("unknown resource permission identifiers are rejected", () => {
  assert.throws(
    () => parsePermissions(["resource.inventory_reports.superuser"]),
    /Stored staff permissions are invalid/,
  );
});
