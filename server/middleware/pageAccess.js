function requiredPermissions(req) {
  const base = (req.baseUrl || "").replace(/\/+$/, "");
  const path = req.path || "/";
  const method = req.method;

  if (base === "/api/items") {
    if (path === "/stock-movements") return ["inventory", "operations"];
    if (path === "/analytics/weekly-best") return ["dashboard", "reports", "inventory"];
    if (method === "GET" && path.startsWith("/scan/")) return ["pos", "inventory"];
    if (method === "GET") return ["pos", "inventory", "operations", "dashboard", "reports"];
    if (method === "POST" && path === "/") return ["inventory"];
    return ["inventory"];
  }

  if (base === "/api/sales") {
    if (path === "/" && method === "POST") return ["pos"];
    if (path === "/" && method === "GET") return ["sales"];
    if (path === "/summary/daily") return ["dashboard", "sales", "reports"];
    if (path === "/customer-receipts" || path.startsWith("/customer-receipts/")) {
      return ["operations", "sales"];
    }
    if (path === "/receivables" || path.endsWith("/receipts")) return ["operations", "sales"];
    if (path.endsWith("/receipt")) return ["pos", "sales", "customers", "operations"];
    return ["sales"];
  }

  if (base === "/api/customers") return ["pos", "customers"];
  if (base === "/api/customer-credit") return ["operations"];
  if (base === "/api/payments") {
    if (method === "POST" && /^\/intents\/[^/]+\/reconcile$/.test(path)) {
      return ["payments"];
    }
    return ["pos", "payments"];
  }
  if (base === "/api/expenses") return ["operations"];
  if (base === "/api/reports") return ["dashboard", "reports"];
  if (base === "/api/resources") return ["resources"];
  if (base === "/api/forecast" || base === "/api/targets") return ["dashboard", "reports"];
  if (base === "/api/activity" && path === "/recent") return ["activity"];
  if (base === "/api/settings" && path === "/business-type" && method === "GET") {
    return [
      "dashboard",
      "pos",
      "inventory",
      "sales",
      "customers",
      "operations",
      "payments",
      "reports",
      "activity",
      "settings",
    ];
  }
  if (base === "/api/settings") return ["settings"];
  return [];
}

function requirePageAccess(req, res, next) {
  const required = requiredPermissions(req);
  const role = String(req.user.role || "").toLowerCase();
  if (role === "admin") return next();
  if (role === "superadmin") {
    if (req.baseUrl === "/api/super-admin") return next();
    if (req.baseUrl === "/api/activity") return next();
    if (
      req.baseUrl === "/api/auth" &&
      ["/me", "/store-setup", "/biometric-eligibility"].includes(req.path || "/")
    ) return next();
    return res.status(403).json({ message: "Store workspace access only" });
  }

  if (!required.length) {
    const base = (req.baseUrl || "").replace(/\/+$/, "");
    const path = req.path || "/";
    const isAccountRoute =
      (base === "/api/auth" && [
        "/me",
        "/store-setup",
        "/biometric-eligibility",
        "/employee-biometric-policy",
      ].includes(path)) ||
      (base === "/api/activity" && path === "/heartbeat") ||
      (base === "/api/users" && ["/profile", "/change-password"].includes(path));
    if (isAccountRoute) return next();
    return res.status(403).json({ message: "Your account does not have access to this store page" });
  }

  const permissions = Array.isArray(req.user.permissions) ? req.user.permissions : [];
  const effectivePermissions = role === "user" && permissions.length === 0
    ? ["pos"]
    : permissions;
  if (required.some((permission) => effectivePermissions.includes(permission))) {
    return next();
  }

  return res.status(403).json({ message: "Your account does not have access to this store page" });
}

module.exports = { requirePageAccess, requiredPermissions };
