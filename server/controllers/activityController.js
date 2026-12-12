const asyncHandler = require("express-async-handler");
const { query } = require("../config/db");
const auditActivity = require("../middleware/auditActivity");

const surfaces = new Set([
  "dashboard",
  "point-of-sale",
  "inventory",
  "sales",
  "customers",
  "settings",
  "other",
]);

const heartbeat = asyncHandler(async (req, res) => {
  const { id, adminId, storeId } = req.user;
  if (!id || !adminId || !storeId) {
    return res.status(400).json({ message: "A store account is required" });
  }
  const requestedSurface = String(req.body?.surface || "other");
  const surface = surfaces.has(requestedSurface) ? requestedSurface : "other";

  await query(`
    CREATE TABLE IF NOT EXISTS smartstock_account_activity (
      user_id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      surface TEXT NOT NULL DEFAULT 'other',
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query(
    `INSERT INTO smartstock_account_activity (user_id, admin_id, store_id, surface, last_seen_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       admin_id = EXCLUDED.admin_id,
       store_id = EXCLUDED.store_id,
       surface = EXCLUDED.surface,
       last_seen_at = NOW()`,
    [String(id), String(adminId), String(storeId), surface]
  );
  res.status(204).end();
});

const recentActivity = asyncHandler(async (req, res) => {
  const rawPage = req.query.page == null ? 1 : Number(req.query.page);
  const rawLimit = req.query.limit == null ? 25 : Number(req.query.limit);
  if (
    !Number.isInteger(rawPage) || rawPage < 1 ||
    !Number.isInteger(rawLimit) || rawLimit < 1
  ) {
    return res.status(400).json({ message: "Invalid activity pagination" });
  }
  const limit = Math.min(rawLimit, 100);

  await auditActivity.ensureAuditTable();
  const isSuperAdmin = String(req.user.role).toLowerCase() === "superadmin";
  if (!isSuperAdmin && !req.user.storeId) {
    return res.status(400).json({ message: "A store account is required" });
  }

  const scope = isSuperAdmin
    ? "WHERE a.route <> '/api/activity/heartbeat'"
    : "WHERE a.store_id = $1 AND a.route <> '/api/activity/heartbeat'";
  const countResult = await query(
    `SELECT COUNT(*)::int AS total
     FROM smartstock_audit_events a
     ${scope}`,
    isSuperAdmin ? [] : [String(req.user.storeId)]
  );
  const total = Number(countResult.rows[0]?.total || 0);
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(rawPage, pageCount);
  const limitPlaceholder = isSuperAdmin ? "$1" : "$2";
  const offsetPlaceholder = isSuperAdmin ? "$2" : "$3";
  const result = await query(
    `SELECT a.id, a.actor_id AS "actorId", a.actor_name AS "actorName",
            a.actor_email AS "actorEmail", a.actor_role AS "actorRole",
            a.method, a.route, a.status_code AS "statusCode",
            a.created_at AS "createdAt", a.store_id AS "storeId",
            s.name AS "storeName"
     FROM smartstock_audit_events a
     LEFT JOIN stores s ON s.id::text = a.store_id
     ${scope}
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
    isSuperAdmin
      ? [limit, (page - 1) * limit]
      : [String(req.user.storeId), limit, (page - 1) * limit]
  );
  res.json({ events: result.rows, page, pageSize: limit, pageCount, total });
});

module.exports = { heartbeat, recentActivity };
