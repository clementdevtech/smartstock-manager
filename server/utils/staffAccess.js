const STAFF_ROLES = ["employee", "store_manager"];
const STAFF_PAGE_IDS = [
  "dashboard",
  "pos",
  "inventory",
  "sales",
  "operations",
  "payments",
  "customers",
  "reports",
  "resources",
  "activity",
];
const { RESOURCE_PERMISSION_IDS } = require("./resourcePermissions");
const STAFF_PERMISSION_IDS = new Set([...STAFF_PAGE_IDS, ...RESOURCE_PERMISSION_IDS]);

function parsePermissions(value) {
  const permissions = typeof value === "string"
    ? JSON.parse(value || "[]")
    : value || [];
  if (
    !Array.isArray(permissions) ||
    permissions.some((permission) => !STAFF_PERMISSION_IDS.has(permission))
  ) {
    throw new Error("Stored staff permissions are invalid");
  }
  return [...new Set(permissions)];
}

module.exports = { STAFF_ROLES, STAFF_PAGE_IDS, STAFF_PERMISSION_IDS, parsePermissions };
