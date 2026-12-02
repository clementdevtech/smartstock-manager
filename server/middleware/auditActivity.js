const { query } = require("../config/db");

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function getRouteTemplate(req) {
  const routePath = req.route?.path;
  if (typeof routePath !== "string") return null;
  if (req.baseUrl) return `${req.baseUrl}${routePath}`.slice(0, 300);

  const actualPath = String(req.originalUrl || req.path || "").split("?")[0];
  if (routePath === "/") return actualPath.slice(0, 300);
  const routePattern = routePath
    .split("/")
    .map((segment) => segment.startsWith(":")
      ? "[^/]+"
      : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("/");
  const match = new RegExp(`${routePattern}$`).exec(actualPath);
  const prefix = match ? actualPath.slice(0, match.index) : "";
  return `${prefix}${routePath}`.slice(0, 300);
}

function createAuditActivity(queryFn = query, warn = console.warn) {
  let tableReady;

  const ensureAuditTable = () => {
    if (!tableReady) {
      tableReady = queryFn(`
        CREATE TABLE IF NOT EXISTS smartstock_audit_events (
          id BIGSERIAL PRIMARY KEY,
          actor_id TEXT NOT NULL,
          actor_name TEXT,
          actor_email TEXT,
          actor_role TEXT NOT NULL,
          admin_id TEXT,
          store_id TEXT,
          method TEXT NOT NULL,
          route TEXT NOT NULL,
          status_code INTEGER NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `).then(() => queryFn(`
        CREATE INDEX IF NOT EXISTS smartstock_audit_events_store_created_idx
        ON smartstock_audit_events (store_id, created_at DESC, id DESC)
      `)).then(() => queryFn(`
        CREATE INDEX IF NOT EXISTS smartstock_audit_events_created_idx
        ON smartstock_audit_events (created_at DESC, id DESC)
      `)).catch((error) => {
        tableReady = null;
        throw error;
      });
    }
    return tableReady;
  };

  const middleware = (req, res, next) => {
    if (!MUTATING_METHODS.has(req.method)) return next();

    res.once("finish", () => {
      const user = req.user;
      if (
        !user?.id ||
        req.path === "/api/activity/heartbeat"
      ) {
        return;
      }

      const route = getRouteTemplate(req);
      if (!route) return;

      ensureAuditTable()
        .then(() => queryFn(
          `INSERT INTO smartstock_audit_events
            (actor_id, actor_name, actor_email, actor_role, admin_id,
             store_id, method, route, status_code)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            String(user.id),
            user.name || null,
            user.email || null,
            String(user.role || "user").toLowerCase(),
            user.adminId ? String(user.adminId) : null,
            user.storeId ? String(user.storeId) : null,
            req.method,
            route,
            res.statusCode,
          ]
        ))
        .catch((error) => warn("Activity audit write failed:", error.message));
    });

    next();
  };

  middleware.ensureAuditTable = ensureAuditTable;
  middleware.getRouteTemplate = getRouteTemplate;
  return middleware;
}

module.exports = createAuditActivity();
module.exports.createAuditActivity = createAuditActivity;
