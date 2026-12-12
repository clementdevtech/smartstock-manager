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
  "activity",
];

function parsePermissions(value) {
  const permissions = typeof value === "string"
    ? JSON.parse(value || "[]")
    : value || [];
  if (
    !Array.isArray(permissions) ||
    permissions.some((permission) => !STAFF_PAGE_IDS.includes(permission))
  ) {
    throw new Error("Stored staff page permissions are invalid");
  }
  return [...new Set(permissions)];
}

module.exports = { STAFF_ROLES, STAFF_PAGE_IDS, parsePermissions };
