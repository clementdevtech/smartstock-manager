const bcrypt = require("bcryptjs");
const asyncHandler = require("express-async-handler");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const { query, getPool, dbStatus } = require("../config/db"); // PostgreSQL (Supabase)
const db = require("../sqlite");            // SQLite (offline)
const sendEmail = require("../utils/email");
const { parsePermissions } = require("../utils/staffAccess");
const { ensureStaffAccessTable } = require("../services/staffAccessService");
const { ensureAdminRecoverySchema } = require("../services/adminRecoveryService");
const storeDatabase = require("../services/storeDatabase");
const logDiagnostic = require("../utils/diagnosticLog");

/* =====================================================
   🔐 HELPERS
===================================================== */
const generateToken = (user) => {
  const payload = {
    id: user.id,
    role: user.role
  };
  const isDesktopStaffSession = process.env.ELECTRON_RUN === "true" &&
    ["employee", "user", "store_manager"].includes(String(user.role || "").toLowerCase());

  if (user.email) payload.email = user.email;
  if (user.adminId) payload.adminId = user.adminId;
  if (user.storeId) {
    payload.storeId = user.storeId;
  }

  return jwt.sign(payload, process.env.JWT_SECRET, {
    expiresIn: isDesktopStaffSession ? "24h" : "7d"
  });
};


/* =====================================================
   1️⃣ CHECK EMAIL EXISTS
===================================================== */
exports.checkEmailExists = async (req, res) => {
  try {
    const { email } = req.query;

    const pg = await query(
      `SELECT 1 FROM users WHERE email = $1`,
      [email]
    );

    const local = db.get(
      `SELECT 1 FROM local_users WHERE email = ?`,
      [email]
    );

    res.json({ exists: pg.rowCount > 0 || !!local });
  } catch {
    res.status(500).json({ message: "Failed to check email" });
  }
};

/* =====================================================
   2️⃣ SEND VERIFICATION EMAIL
===================================================== */
exports.sendVerificationEmail = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ message: "Email required" });

    const code = String(crypto.randomInt(100000, 1000000));

    await query(`DELETE FROM verification_codes WHERE email = $1`, [email]);

    await query(
      `
      INSERT INTO verification_codes (email, code, expires_at)
      VALUES ($1,$2, now() + interval '10 minutes')
      `,
      [email, code]
    );

    await sendEmail(
      email,
      "SmartStock Verification Code",
      `
      <h2>SmartStock Verification</h2>
      <h1>${code}</h1>
      <p>Expires in 10 minutes</p>
      `
    );

    res.json({ message: "Verification code sent" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Failed to send code" });
  }
};

/* =====================================================
   3️⃣ VERIFY EMAIL CODE → ISSUE RESET TOKEN
===================================================== */
exports.verifyEmailCode = async (req, res) => {
  try {
    const { email, code } = req.body;

    // 1️⃣ Check verification code
    const result = await query(
      `
      SELECT * FROM verification_codes
      WHERE email = $1 AND code = $2
      `,
      [email, code]
    );

    if (!result.rowCount) {
      return res.status(400).json({ message: "Invalid code" });
    }

    const record = result.rows[0];
    if (new Date(record.expires_at) < new Date()) {
      return res.status(400).json({ message: "Code expired" });
    }

    // 2️⃣ Generate reset token
    const resetToken = crypto.randomBytes(32).toString("hex");
    const hashedToken = crypto
      .createHash("sha256")
      .update(resetToken)
      .digest("hex");

    // 3️⃣ Try Postgres first
    const pgUpdate = await query(
      `
      UPDATE users
      SET reset_password_token = $1,
          reset_password_expire = now() + interval '15 minutes'
      WHERE email = $2
      RETURNING id
      `,
      [hashedToken, email]
    );

    // 4️⃣ Fallback to SQLite (offline users)
    if (!pgUpdate.rowCount) {
      db.run(
        `
        UPDATE local_users
        SET reset_password_token = ?,
            reset_password_expire = datetime('now', '+15 minutes')
        WHERE email = ?
        `,
        [hashedToken, email]
      );
    }

    // 5️⃣ Cleanup verification code
    await query(
      `DELETE FROM verification_codes WHERE email = $1`,
      [email]
    );

    // 6️⃣ Return raw token to client
    res.json({
      verified: true,
      token: resetToken
    });

  } catch (err) {
    console.error("❌ Verify email code error:", err);
    res.status(500).json({ message: "Verification failed" });
  }
};

/* =====================================================
   4️⃣ VALIDATE PRODUCT KEY
===================================================== */
exports.validateProductKey = async (req, res) => {
  try {
    const key = req.query.productKey;

    const result = await query(
      `SELECT 1 FROM product_keys WHERE key = $1 AND used = false`,
      [key]
    );

    res.json({ valid: result.rowCount > 0 });
  } catch(err) {
    console.error(`Error in validating key`, err.message);
    res.status(500).json({ message: "Key check failed" });
  }
};

/* =====================================================
   5️⃣ ASSIGN PRODUCT KEY + LICENSE
===================================================== */
exports.assignProductKeyToEmail = async (req, res) => {
  try {
    const { email, productKey } = req.body;
    if (!email || !productKey) {
      return res.status(400).json({ message: "Email and product key required" });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const pool = getPool();
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const result = await client.query(
        `UPDATE product_keys
         SET used = true, assigned_email = $1
         WHERE key = $2 AND used = false
         RETURNING key`,
        [normalizedEmail, productKey]
      );

      if (!result.rowCount) {
        await client.query("ROLLBACK");
        return res.status(400).json({ message: "Invalid or used key" });
      }

      await client.query(
        `INSERT INTO licensed_users (email, product_key, activated)
         VALUES ($1,$2,true)
         ON CONFLICT (email)
         DO UPDATE SET
           product_key = EXCLUDED.product_key,
           activated = true,
           activated_at = now()`,
        [normalizedEmail, productKey]
      );

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    res.json({ success: true });
  } catch {
    res.status(500).json({ message: "Failed to assign key" });
  }
};

/* =====================================================
   6️⃣ VALIDATE INVITE CODE
===================================================== */
exports.validateInviteCode = async (req, res) => {
  try {
    const { code } = req.query;

    const result = await query(
      `SELECT 1 FROM invite_codes WHERE code = $1 AND used = false`,
      [code]
    );

    res.json({ valid: result.rowCount > 0 });
  } catch {
    res.status(500).json({ message: "Invite check failed" });
  }
};

/* =====================================================
   7️⃣ REGISTER
===================================================== */
exports.register = async (req, res) => {
  try {
    const {
      email,
      password,
      storeName,
      phone,
      logoUrl,
      productKey,
      inviteCode,
      Admin
    } = req.body;


    if (!email || !password || !storeName) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    if (Admin !== true && Admin !== "true") {
      return res.status(403).json({
        message: "Only administrators can register. Employees and managers must be created by their administrator.",
      });
    }

    const hashed = await bcrypt.hash(password, 12);

    /* =====================================================
       🥇 FIRST ADMIN → POSTGRES ONLY
    ===================================================== */
    if (Admin === true || Admin === "true") {
      if (!productKey) {
        return res.status(400).json({ message: "Product key required" });
      }

      const normalizedEmail = email.toLowerCase().trim();
      const pool = getPool();
      const client = await pool.connect();

      try {
        await client.query("BEGIN");

        const keyResult = await client.query(
          `UPDATE product_keys
           SET used = true, assigned_email = $1
           WHERE key = $2 AND used = false
           RETURNING key`,
          [normalizedEmail, productKey]
        );
        if (!keyResult.rowCount) {
          await client.query("ROLLBACK");
          return res.status(400).json({ message: "Invalid or used product key" });
        }

        if (inviteCode) {
          const inviteResult = await client.query(
            `UPDATE invite_codes
             SET used = true
             WHERE code = $1 AND used = false
             RETURNING code`,
            [inviteCode]
          );
          if (!inviteResult.rowCount) {
            await client.query("ROLLBACK");
            return res.status(400).json({ message: "Invalid invite code" });
          }
        }

        const result = await client.query(
          `INSERT INTO users (name, email, phone, password, role, logo_url)
           VALUES ($1, $2, $3, $4, 'admin', $5)
           RETURNING *`,
          [storeName, normalizedEmail, phone, hashed, logoUrl || null]
        );
        const adminUser = result.rows[0];

        await client.query(
          `INSERT INTO licensed_users (email, product_key, activated, activated_at)
           VALUES ($1, $2, true, now())
           ON CONFLICT (email)
           DO UPDATE SET
             product_key = EXCLUDED.product_key,
             activated = true,
             activated_at = now()`,
          [normalizedEmail, productKey]
        );

        const storeResult = await client.query(
          `INSERT INTO stores (name, admin_id)
           VALUES ($1, $2)
           RETURNING id`,
          [storeName, adminUser.id]
        );
        const storeId = storeResult.rows[0].id;

        await client.query(
          `INSERT INTO business_settings (store_id, admin_id, currency, tax_rate)
           VALUES ($1, $2, $3, $4)`,
          [storeId, adminUser.id, 'USD', 0.15]
        );

        await client.query("COMMIT");

        const user = {
          id: adminUser.id,
          name: adminUser.name,
          email: adminUser.email,
          role: adminUser.role,
          storeId,
          isSuperAdmin: adminUser.role === "superadmin",
        };

        return res.json({
          user,
          role: "admin",
          token: generateToken(user),
        });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
      }

    return res.status(403).json({
      message: "Only administrators can register. Employees and managers must be created by their administrator.",
    });

  } catch (err) {
    console.error("❌ Registration failed:", err);
    if (err.code === "23505" || err.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({
        message: "An account with this email already exists. Sign in or use another email.",
      });
    }
    res.status(500).json({ message: "Registration failed" });
  }
};



/* =====================================================
   8️⃣ LOGIN
===================================================== */
exports.loginUser = async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (
      typeof email !== "string" ||
      typeof password !== "string" ||
      !email.trim() ||
      !password
    ) {
      return res.status(400).json({ message: "Email and password required" });
    }

    const normalizedEmail = email.toLowerCase().trim();

    let controlDatabaseUnavailable = false;
    let adminResult;
    try {
      await ensureAdminRecoverySchema(query);
      adminResult = await query(
        `
        SELECT u.*, s.id AS store_id, s.name AS store_name
        FROM users u
        LEFT JOIN stores s ON s.admin_id = u.id
        WHERE LOWER(u.email) = $1
          AND u.role IN ('admin', 'superadmin')
          AND u.deleted_at IS NULL
        ORDER BY s.id
        LIMIT 1
        `,
        [normalizedEmail]
      );
    } catch (err) {
      controlDatabaseUnavailable = true;
      logDiagnostic("auth_admin_lookup_failed", req, err, {
        controlPostgres: dbStatus(),
      });
    }

    if (adminResult?.rowCount) {
      const user = adminResult.rows[0];

      const match = await bcrypt.compare(password, user.password);
      if (!match) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      // 🔥 SELF-HEAL: Auto-create store if missing
      if (!user.store_id && user.role === "admin") {
        const storeResult = await query(
          `
          INSERT INTO stores (name, admin_id)
          VALUES ($1, $2)
          RETURNING id
          `,
          [user.name, user.id]
        );

        user.store_id = storeResult.rows[0].id;
      }

      const userWithStore = {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        storeId: user.store_id,
        storeName: user.store_name,
        adminId: user.role === "admin" ? user.id : undefined,
        permissions: [],
        isSuperAdmin: user.role === "superadmin",
      };

      return res.json({
        user: userWithStore,
        role: user.role,
        token: generateToken(userWithStore)
      });
    }

    let manager;
    if (!controlDatabaseUnavailable) {
      try {
        await ensureStaffAccessTable(query);
        const result = await query(
          `SELECT u.id::text AS id, u.name, u.email, u.password,
                  s.name AS store_name, sa.admin_id, sa.store_id,
                  sa.permissions
           FROM users u
           JOIN smartstock_staff_access sa ON sa.user_id = u.id::text
           LEFT JOIN stores s ON s.id::text = sa.store_id
           WHERE LOWER(u.email) = $1 AND sa.role = 'store_manager'
             AND sa.deleted_at IS NULL
           LIMIT 1`,
          [normalizedEmail],
        );
        manager = result.rows[0] || null;
      } catch (err) {
        controlDatabaseUnavailable = true;
        logDiagnostic("auth_manager_lookup_failed", req, err, {
          controlPostgres: dbStatus(),
        });
      }
    }

    if (manager) {
      let pool;
      try {
        pool = await storeDatabase.getStorePool(manager.admin_id, manager.store_id);
        if (!pool) {
          throw Object.assign(
            new Error("The administrator's PostgreSQL database is not configured."),
            { statusCode: 409, code: "STORE_DATABASE_NOT_CONFIGURED" },
          );
        }

        const findManager = () => pool.query(
          `SELECT name, email, password_hash, permissions
           FROM smartstock_staff_accounts
           WHERE admin_id = $1 AND store_id = $2 AND email = $3
             AND deleted_at IS NULL
           LIMIT 1`,
          [String(manager.admin_id), String(manager.store_id), normalizedEmail],
        );
        let tenantResult = await findManager();
        let tenantManager = tenantResult.rows[0];

        if (!tenantManager) {
          const legacyPasswordMatches = await bcrypt.compare(password, manager.password);
          if (!legacyPasswordMatches) {
            return res.status(401).json({ message: "Invalid email or password" });
          }

          await pool.query(
            `INSERT INTO smartstock_staff_accounts
               (admin_id, store_id, email, name, password_hash, permissions)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb)
             ON CONFLICT (admin_id, store_id, email) DO NOTHING`,
            [
              String(manager.admin_id),
              String(manager.store_id),
              normalizedEmail,
              manager.name,
              manager.password,
              JSON.stringify(parsePermissions(manager.permissions)),
            ],
          );
          tenantResult = await findManager();
          tenantManager = tenantResult.rows[0];
        }

        if (!tenantManager) {
          throw new Error("The manager account could not be initialized in the administrator database.");
        }

        const tenantPasswordMatches = await bcrypt.compare(password, tenantManager.password_hash);
        if (!tenantPasswordMatches) {
          return res.status(401).json({ message: "Invalid email or password" });
        }

        const userWithStore = {
          id: manager.id,
          name: tenantManager.name,
          email: tenantManager.email,
          role: "store_manager",
          storeId: String(manager.store_id),
          storeName: manager.store_name,
          adminId: String(manager.admin_id),
          permissions: parsePermissions(tenantManager.permissions),
        };
        return res.json({
          user: userWithStore,
          role: userWithStore.role,
          token: generateToken(userWithStore),
        });
      } catch (error) {
        logDiagnostic("auth_manager_store_database_failed", req, error, {
          controlPostgres: dbStatus(),
        });
        return res.status(error.statusCode || 503).json({
          message: error.code === "STORE_DATABASE_NOT_CONFIGURED"
            ? "Your administrator must finish store database setup before managers can sign in."
            : "The administrator's PostgreSQL database is unavailable. Contact your administrator.",
        });
      }
    }

    /* =====================================================
       SQLITE AUTHENTICATION (EMPLOYEES ONLY)
    ===================================================== */
    const local = db.get(
      `SELECT * FROM local_users WHERE email = ? AND deletedAt IS NULL`,
      [normalizedEmail]
    );

    if (!local) {
      if (controlDatabaseUnavailable || !dbStatus().connected) {
        return res.status(503).json({
          message: "PostgreSQL authentication is unavailable. Local employee accounts can still sign in.",
        });
      }
      return res.status(401).json({ message: "Invalid email or password" });
    }

    if (local.staffRole?.toLowerCase() === "store_manager") {
      return res.status(503).json({
        message: "Manager sign-in requires the administrator's PostgreSQL database. Local SQLite is for employee accounts.",
      });
    }

    if (local.role && local.role !== "user") {
      return res.status(403).json({
        message: "Invalid user type"
      });
    }

    const match = await bcrypt.compare(password, local.password);
    if (!match) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    const user = {
      id: local.id,
      name: local.name || local.storeName,
      email: local.email,
      role: local.staffRole || "user",
      adminId: local.adminId || local.id,
      storeId: local.storeId || "default-store",
      permissions: parsePermissions(local.permissions),
    };

    return res.json({
      user,
      role: user.role,
      token: generateToken(user)
    });

  } catch (err) {
    console.error("❌ Login error:", err);
    res.status(500).json({ message: "Login failed" });
  }
};

exports.getStoreSetupStatus = async (req, res) => {
  try {
    const adminId = req.user?.adminId || req.user?.id;
    const storeId = req.user?.storeId;
    if (!adminId || !storeId) {
      return res.status(409).json({
        configured: false,
        message: "A store must be assigned to this account before continuing.",
      });
    }

    const configured = await storeDatabase.isStoreDatabaseConfigured(adminId, storeId);
    if (configured && process.env.ELECTRON_RUN !== "true") {
      await storeDatabase.getStorePool(adminId, storeId);
    }
    return res.json({ configured });
  } catch (error) {
    logDiagnostic("store_setup_status_check_failed", req, error, {
      controlPostgres: dbStatus(),
    });
    return res.status(503).json({
      message: "The configured store database could not be reached. Retry or update its connection settings.",
    });
  }
};

exports.listAdminStores = asyncHandler(async (req, res) => {
  if (String(req.user?.role || "").toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Store administrator access only" });
  }
  if (!dbStatus().connected) {
    return res.status(503).json({ message: "Store selection requires a live control database." });
  }

  const adminId = String(req.user.adminId || req.user.id);
  const { rows } = await query(
    `SELECT s.id::text AS "storeId", s.name AS "storeName",
            COALESCE(bs.address, '') AS location
     FROM stores s
     LEFT JOIN LATERAL (
       SELECT address
       FROM business_settings
       WHERE admin_id::text = s.admin_id::text AND store_id::text = s.id::text
       ORDER BY created_at ASC
       LIMIT 1
     ) bs ON true
     WHERE s.admin_id::text = $1
     ORDER BY s.name, s.id`,
    [adminId],
  );
  return res.json({ stores: rows });
});

exports.selectAdminStore = asyncHandler(async (req, res) => {
  if (String(req.user?.role || "").toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Store administrator access only" });
  }
  if (!dbStatus().connected) {
    return res.status(503).json({ message: "Store selection requires a live control database." });
  }

  const storeId = typeof req.body?.storeId === "string" ? req.body.storeId.trim() : "";
  if (!storeId || storeId.length > 128) {
    return res.status(400).json({ message: "Select a valid store" });
  }
  const adminId = String(req.user.adminId || req.user.id);
  const { rows } = await query(
    `SELECT s.id::text AS "storeId", s.name AS "storeName",
            COALESCE(bs.address, '') AS location
     FROM stores s
     LEFT JOIN LATERAL (
       SELECT address
       FROM business_settings
       WHERE admin_id::text = s.admin_id::text AND store_id::text = s.id::text
       ORDER BY created_at ASC
       LIMIT 1
     ) bs ON true
     WHERE s.id::text = $1 AND s.admin_id::text = $2
     LIMIT 1`,
    [storeId, adminId],
  );
  const store = rows[0];
  if (!store) return res.status(404).json({ message: "Store not found for this administrator" });

  const user = {
    id: String(req.user.id),
    name: req.user.name,
    email: req.user.email,
    role: "admin",
    adminId,
    storeId: store.storeId,
    storeName: store.storeName,
    permissions: [],
    isSuperAdmin: false,
  };
  return res.json({ user, token: generateToken(user) });
});

/* =====================================================
   9️⃣ GET CURRENT USER (ME)
===================================================== */ 
exports.getMe = async (req, res) => {
  res.json({
    id: req.user.id,
    name: req.user.name,
    email: req.user.email,
    role: req.user.role,
    storeId: req.user.storeId,
    adminId: req.user.adminId,
    permissions: req.user.permissions,
    isSuperAdmin: req.user.role === "superadmin",
  });
};

/* =====================================================
   9️⃣ REQUEST PASSWORD RESET
===================================================== */
exports.requestPasswordReset = async (req, res) => {
  try {
    const { email } = req.body;

    await ensureAdminRecoverySchema(query);
    const pg = await query(
      `SELECT 1 FROM users WHERE email = $1 AND deleted_at IS NULL`,
      [email],
    );
    const local = db.get(`SELECT 1 FROM local_users WHERE email = ?`, [email]);

    if (!pg.rowCount && !local)
      return res.status(400).json({ message: "Email not found" });

    const code = String(crypto.randomInt(100000, 1000000));

    await query(`DELETE FROM verification_codes WHERE email = $1`, [email]);

    await query(
      `
      INSERT INTO verification_codes (email, code, expires_at)
      VALUES ($1,$2, now() + interval '10 minutes')
      `,
      [email, code]
    );

    await sendEmail(email, "SmartStock Reset Code", `<h1>${code}</h1>`);

    res.json({ message: "Reset code sent" });
  } catch {
    res.status(500).json({ message: "Failed to send reset code" });
  }
};

/* =====================================================
   🔟 RESEND RESET CODE
===================================================== */
exports.resendResetCode = exports.requestPasswordReset;

/* =====================================================
   1️⃣1️⃣ VERIFY RESET CODE
===================================================== */
exports.verifyResetCode = async (req, res) => {
  try {
    const { email, code } = req.body;

    const result = await query(
      `
      SELECT 1 FROM verification_codes
      WHERE email = $1 AND code = $2 AND expires_at > now()
      `,
      [email, code]
    );

    res.json({ verified: result.rowCount > 0 });
  } catch {
    res.status(500).json({ message: "Verification failed" });
  }
};

/* =====================================================
   1️⃣2️⃣ RESET PASSWORD (POSTGRES + SQLITE)
===================================================== */
exports.resetPassword = async (req, res) => {
  try {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
      return res.status(400).json({ message: "Token and password required" });
    }

    const hashedToken = crypto
      .createHash("sha256")
      .update(token)
      .digest("hex");

    const hashedPassword = await bcrypt.hash(newPassword, 12);

    // 1️⃣ Try Postgres
    const pg = await query(
      `
      UPDATE users
      SET password = $1,
          reset_password_token = NULL,
          reset_password_expire = NULL
      WHERE reset_password_token = $2
        AND reset_password_expire > now()
      RETURNING id
      `,
      [hashedPassword, hashedToken]
    );

    if (pg.rowCount) {
      return res.json({ message: "Password updated" });
    }

    // 2️⃣ Fallback to SQLite
    const local = db.run(
      `
      UPDATE local_users
      SET password = ?,
          reset_password_token = NULL,
          reset_password_expire = NULL
      WHERE reset_password_token = ?
        AND reset_password_expire > datetime('now')
      `,
      [hashedPassword, hashedToken]
    );

    if (local.changes) {
      return res.json({ message: "Password updated" });
    }

    // 3️⃣ Nothing matched
    res.status(400).json({ message: "Invalid or expired token" });

  } catch (err) {
    console.error("❌ Password reset error:", err);
    res.status(500).json({ message: "Password reset failed" });
  }
};
