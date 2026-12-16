const jwt = require("jsonwebtoken");
const { query, dbStatus } = require("../config/db"); // Postgres
const db = require("../sqlite"); // SQLite (offline)
const { parsePermissions } = require("../utils/staffAccess");
const { ensureStaffAccessTable } = require("../services/staffAccessService");
const { ensureAdminRecoverySchema } = require("../services/adminRecoveryService");
const { requirePageAccess } = require("./pageAccess");

/* =====================================================
   AUTH MIDDLEWARE (HYBRID: SUPABASE + CUSTOM JWT)
===================================================== */
const protect = async (req, res, next) => {
  let token;

  /* ===============================
     1️⃣ EXTRACT TOKEN
  =============================== */
  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith("Bearer ")
  ) {
    token = req.headers.authorization.split(" ")[1];
  }

  if (!token) {
    return res.status(401).json({
      message: "Not authorized, no token provided",
    });
  }

  try {
    if (!process.env.JWT_SECRET) {
      return res.status(401).json({
        message: "Authentication is not configured",
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });

    /* ===============================
       3️⃣ NORMALIZE USER DATA
    =============================== */
    const userId = decoded.id || decoded.sub;
    const email = decoded.email || null;
    const localStaffToken = Boolean(
      email &&
      ["employee", "user"].includes(String(decoded.role || "").toLowerCase())
    );
    const staffToken = Boolean(
      email &&
      ["employee", "user", "store_manager"].includes(String(decoded.role || "").toLowerCase())
    );

    let user = null;
    let authSource = null;
    let controlStaffAccess = null;

    if (staffToken && decoded.adminId && decoded.storeId && dbStatus().connected) {
      try {
        await ensureStaffAccessTable(query);
        const access = await query(
          `SELECT sa.deleted_at, sa.permissions, sa.role
           FROM users u
           JOIN smartstock_staff_access sa ON sa.user_id = u.id::text
           WHERE LOWER(u.email) = $1
             AND sa.admin_id = $2
             AND sa.store_id = $3
           LIMIT 1`,
          [email.toLowerCase(), String(decoded.adminId), String(decoded.storeId)]
        );
        if (!access.rows[0] || access.rows[0].deleted_at) {
          return res.status(401).json({ message: "This staff account is no longer active" });
        }
        controlStaffAccess = access.rows[0];
      } catch (err) {
        console.warn("Staff revocation check failed:", err.code || "database error");
        return res.status(503).json({
          message: "Staff account status could not be verified",
        });
      }
    }

    /* ===============================
       4️⃣ POSTGRES LOOKUP (ONLINE)
    =============================== */
    if (userId && !localStaffToken) {
      try {
        await ensureAdminRecoverySchema(query);
        await ensureStaffAccessTable(query);
        const result = await query(
          `SELECT u.id, u.name, u.email,
                  COALESCE(sa.role, u.role) AS role,
                  COALESCE(s.id::text, sa.store_id) AS "storeId",
                  COALESCE(s.name, staff_store.name) AS "storeName",
                  sa.admin_id AS "adminId",
                  sa.permissions
           FROM users u
           LEFT JOIN stores s ON s.admin_id::text = u.id::text
             AND (LOWER(u.role) <> 'admin' OR $2::text IS NULL OR s.id::text = $2::text)
           LEFT JOIN smartstock_staff_access sa ON sa.user_id = u.id::text
           LEFT JOIN stores staff_store ON staff_store.id::text = sa.store_id
           WHERE u.id = $1
             AND u.deleted_at IS NULL
             AND (sa.user_id IS NULL OR sa.deleted_at IS NULL)
           ORDER BY s.id
           LIMIT 1`,
          [userId, decoded.storeId ? String(decoded.storeId) : null]
        );

        if (result.rows.length) {
          user = result.rows[0];
          authSource = "postgres";
          if (
            user.role?.toLowerCase() === "admin" &&
            decoded.storeId &&
            !user.storeId
          ) {
            return res.status(401).json({ message: "This store is not assigned to the administrator" });
          }
        }
      } catch (err) {
        console.warn(
          "⚠️ Postgres query failed, fallback to SQLite:",
          err.message
        );
      }
    }

    if (authSource === "postgres" && user?.role?.toLowerCase() === "admin" && !user.storeId) {
      const storeResult = await query(
        `INSERT INTO stores (name, admin_id)
         VALUES ($1, $2)
         RETURNING id`,
        [user.name || user.email || "Store", user.id]
      );
      user.storeId = storeResult.rows[0]?.id;
      if (!user.storeId) throw new Error("Could not provision a store for this admin");
    }

    /* ===============================
       5️⃣ SQLITE FALLBACK (OFFLINE)
    =============================== */
    if (!user && email) {
      try {
        const local = await db.get(
          `SELECT id, email, COALESCE(name, storeName) AS name,
                  staffRole AS role, storeId, adminId, permissions
           FROM local_users WHERE email = ? AND deletedAt IS NULL`,
          [email.toLowerCase()]
        );

        if (local) {
          user = local;
          authSource = "sqlite";
        }
      } catch (err) {
        console.warn("⚠️ SQLite lookup failed:", err.message);
      }
    }

    /* A verified token can authorize a cached session while Postgres is offline. */
    if (!user) {
      if (staffToken) {
        return res.status(401).json({ message: "The local staff account is unavailable" });
      }
      if (
        dbStatus().connected &&
        ["admin", "superadmin"].includes(String(decoded.role || "").toLowerCase())
      ) {
        return res.status(401).json({ message: "This administrator account is no longer active" });
      }
      if (!userId || !["admin", "superadmin", "user", "store_manager", "employee"].includes(decoded.role)) {
        return res.status(401).json({ message: "Invalid token claims" });
      }
      user = {
        id: userId,
        email,
        name: decoded.name || "Offline user",
        role: decoded.role,
        storeId: decoded.storeId || null,
        adminId: decoded.adminId || userId,
      };
      authSource = "token";
    }

    if (user && localStaffToken && controlStaffAccess) {
      user.permissions = controlStaffAccess.permissions;
      user.role = controlStaffAccess.role;
    }

    /* ===============================
       7️⃣ ATTACH USER TO REQUEST
    =============================== */
    req.user = {
      ...user,
      authSource,
      adminId: user.adminId || user.id,
      storeId: user.storeId || decoded.storeId || null,
      permissions: parsePermissions(user.permissions),
    };

    return requirePageAccess(req, res, next);
  } catch (err) {
    console.error("❌ Auth middleware error:", err.message);

    return res.status(401).json({
      message: "Not authorized, invalid token",
    });
  }
};

module.exports = { protect };