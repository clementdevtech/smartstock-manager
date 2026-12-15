const asyncHandler = require("express-async-handler");
const { getPool, query } = require("../config/db");
const { ensureStaffAccessTable } = require("../services/staffAccessService");

const POLICY_TABLE = "smartstock_employee_biometric_policy";
const STAFF_ROLES_ALLOWED_TO_MANAGE = new Set(["admin", "store_manager"]);

async function ensurePolicyTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS ${POLICY_TABLE} (
      admin_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      employee_email TEXT NOT NULL,
      biometric_allowed BOOLEAN NOT NULL,
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (admin_id, store_id, employee_email)
    )
  `);
}

function getTenant(req) {
  const adminId = req.user?.adminId || req.user?.id;
  const storeId = req.user?.storeId;
  if (!adminId || !storeId) return null;
  return { adminId: String(adminId), storeId: String(storeId) };
}

function canManagePolicy(req) {
  return STAFF_ROLES_ALLOWED_TO_MANAGE.has(
    String(req.user?.role || "").toLowerCase(),
  );
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

const getEligibility = asyncHandler(async (req, res) => {
  const role = String(req.user?.role || "").toLowerCase();
  if (["admin", "superadmin", "store_manager"].includes(role)) {
    return res.json({ allowed: true });
  }
  if (!["employee", "user"].includes(role)) {
    return res.json({ allowed: false });
  }

  const tenant = getTenant(req);
  const email = normalizeEmail(req.user?.email);
  if (!tenant || !email) return res.json({ allowed: false });

  await ensurePolicyTable();
  const result = await query(
    `SELECT COALESCE(employee.biometric_allowed, store.biometric_allowed, FALSE) AS allowed
     FROM (SELECT $1::text AS admin_id, $2::text AS store_id, $3::text AS email) account
     LEFT JOIN ${POLICY_TABLE} store
       ON store.admin_id = account.admin_id
      AND store.store_id = account.store_id
      AND store.employee_email = ''
     LEFT JOIN ${POLICY_TABLE} employee
       ON employee.admin_id = account.admin_id
      AND employee.store_id = account.store_id
      AND employee.employee_email = account.email`,
    [tenant.adminId, tenant.storeId, email],
  );

  return res.json({ allowed: result.rows[0]?.allowed === true });
});

const getPolicy = asyncHandler(async (req, res) => {
  if (!canManagePolicy(req)) {
    return res.status(403).json({ message: "Store manager access required" });
  }

  const tenant = getTenant(req);
  if (!tenant) {
    return res.status(400).json({ message: "A store is required to manage biometric access" });
  }

  await ensurePolicyTable();
  await ensureStaffAccessTable(query);

  const [defaultResult, employeeResult] = await Promise.all([
    query(
      `SELECT biometric_allowed
       FROM ${POLICY_TABLE}
       WHERE admin_id = $1 AND store_id = $2 AND employee_email = ''`,
      [tenant.adminId, tenant.storeId],
    ),
    query(
      `SELECT u.id::text AS id, u.name, LOWER(u.email) AS email,
              policy.biometric_allowed AS override
       FROM users u
       JOIN smartstock_staff_access sa ON sa.user_id = u.id::text
       LEFT JOIN ${POLICY_TABLE} policy
         ON policy.admin_id = sa.admin_id
        AND policy.store_id = sa.store_id
        AND policy.employee_email = LOWER(u.email)
       WHERE sa.admin_id = $1 AND sa.store_id = $2 AND sa.role = 'employee'
         AND sa.deleted_at IS NULL
       ORDER BY u.name, u.email`,
      [tenant.adminId, tenant.storeId],
    ),
  ]);

  return res.json({
    defaultEnabled: defaultResult.rows[0]?.biometric_allowed === true,
    employees: employeeResult.rows.map((employee) => ({
      id: employee.id,
      name: employee.name,
      email: employee.email,
      override: typeof employee.override === "boolean" ? employee.override : null,
    })),
  });
});

const updatePolicy = asyncHandler(async (req, res) => {
  if (!canManagePolicy(req)) {
    return res.status(403).json({ message: "Store manager access required" });
  }

  const tenant = getTenant(req);
  if (!tenant) {
    return res.status(400).json({ message: "A store is required to manage biometric access" });
  }

  const { defaultEnabled, overrides } = req.body || {};
  if (
    typeof defaultEnabled !== "boolean" ||
    !Array.isArray(overrides) ||
    overrides.length > 500
  ) {
    return res.status(400).json({ message: "Provide a store default and valid employee overrides" });
  }

  const normalizedOverrides = [];
  const seenEmails = new Set();
  for (const entry of overrides) {
    const email = normalizeEmail(entry?.email);
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !(entry.allowed === null || typeof entry.allowed === "boolean") ||
      seenEmails.has(email)
    ) {
      return res.status(400).json({ message: "Employee biometric overrides are invalid" });
    }
    seenEmails.add(email);
    normalizedOverrides.push({ email, allowed: entry.allowed });
  }

  await ensurePolicyTable();
  await ensureStaffAccessTable(query);

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");

    if (normalizedOverrides.length) {
      const emails = normalizedOverrides.map(({ email }) => email);
      const employees = await client.query(
        `SELECT LOWER(u.email) AS email
         FROM users u
         JOIN smartstock_staff_access sa ON sa.user_id = u.id::text
         WHERE sa.admin_id = $1 AND sa.store_id = $2 AND sa.role = 'employee'
           AND sa.deleted_at IS NULL
           AND LOWER(u.email) = ANY($3::text[])`,
        [tenant.adminId, tenant.storeId, emails],
      );
      const employeeEmails = new Set(employees.rows.map(({ email }) => email));
      if (emails.some((email) => !employeeEmails.has(email))) {
        await client.query("ROLLBACK");
        return res.status(400).json({ message: "One or more employees do not belong to this store" });
      }
    }

    await client.query(
      `INSERT INTO ${POLICY_TABLE}
         (admin_id, store_id, employee_email, biometric_allowed, updated_by)
       VALUES ($1, $2, '', $3, $4)
       ON CONFLICT (admin_id, store_id, employee_email) DO UPDATE SET
         biometric_allowed = EXCLUDED.biometric_allowed,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()`,
      [tenant.adminId, tenant.storeId, defaultEnabled, String(req.user.id)],
    );

    for (const { email, allowed } of normalizedOverrides) {
      if (allowed === null) {
        await client.query(
          `DELETE FROM ${POLICY_TABLE}
           WHERE admin_id = $1 AND store_id = $2 AND employee_email = $3`,
          [tenant.adminId, tenant.storeId, email],
        );
      } else {
        await client.query(
          `INSERT INTO ${POLICY_TABLE}
             (admin_id, store_id, employee_email, biometric_allowed, updated_by)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (admin_id, store_id, employee_email) DO UPDATE SET
             biometric_allowed = EXCLUDED.biometric_allowed,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()`,
          [tenant.adminId, tenant.storeId, email, allowed, String(req.user.id)],
        );
      }
    }

    await client.query("COMMIT");
    return res.json({ defaultEnabled, overrides: normalizedOverrides });
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Biometric policy transaction rollback failed:", rollbackError.message);
    }
    throw error;
  } finally {
    client.release();
  }
});

module.exports = { getEligibility, getPolicy, updatePolicy };
