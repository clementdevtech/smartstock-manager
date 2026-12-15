const asyncHandler = require("express-async-handler");
const crypto = require("crypto");
const db = require("../sqlite");
const syncEmployees = require("../sync/syncEmployees");

/* ================= CREATE ================= */
exports.createEmployee = asyncHandler(async (req, res) => {
  const { full_name, phone, email, position } = req.body;
  const rawAdminId = req.user.adminId || req.user.id;
  const rawStoreId = req.user.storeId;
  if (
    typeof full_name !== "string" ||
    !full_name.trim() ||
    full_name.trim().length > 120 ||
    !rawStoreId ||
    !rawAdminId
  ) {
    return res.status(400).json({ message: "A valid employee name and store are required" });
  }
  const adminId = String(rawAdminId);
  const storeId = String(rawStoreId);

  const id = crypto.randomUUID();
  db.run(
    `INSERT INTO local_employees
       (id, full_name, phone, email, position, adminId, storeId)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      full_name.trim(),
      typeof phone === "string" ? phone.trim() : null,
      typeof email === "string" ? email.trim().toLowerCase() : null,
      typeof position === "string" ? position.trim() : null,
      adminId,
      storeId,
    ]
  );

  await syncEmployees({ tenant: { adminId, storeId } });
  const employee = db.get(
    `SELECT id, full_name, phone, email, position,
            adminId AS admin_id, storeId AS store_id, createdAt AS created_at,
            syncStatus
     FROM local_employees
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [id, adminId, storeId]
  );
  res.status(201).json(employee);
});

/* ================= GET ================= */
exports.getEmployees = asyncHandler(async (req, res) => {
  const adminId = String(req.user.adminId || req.user.id);
  const storeId = String(req.user.storeId);

  await syncEmployees({ tenant: { adminId, storeId } });
  const employees = db.all(
    `SELECT id, full_name, phone, email, position,
            adminId AS admin_id, storeId AS store_id, createdAt AS created_at,
            syncStatus
     FROM local_employees
     WHERE adminId = ? AND storeId = ? AND deletedAt IS NULL
     ORDER BY createdAt DESC`,
    [adminId, storeId]
  );

  res.json(employees);
});

exports.deleteEmployee = asyncHandler(async (req, res) => {
  if (req.user.role?.toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Store administrator access only" });
  }

  const adminId = String(req.user.adminId || req.user.id || "");
  const storeId = String(req.user.storeId || "");
  const id = String(req.params.id || "").trim();
  if (!adminId || !storeId || !id || id.length > 128) {
    return res.status(400).json({ message: "A valid employee and store are required" });
  }

  const employee = db.get(
    `SELECT id, deletedAt FROM local_employees
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [id, adminId, storeId],
  );
  if (!employee) return res.status(404).json({ message: "Employee record not found" });
  if (employee.deletedAt) {
    return res.status(409).json({ message: "Employee record is already in recovery" });
  }

  const deletedAt = new Date().toISOString();
  db.run(
    `UPDATE local_employees
     SET deletedAt = ?, deletedBy = ?, syncStatus = 'pending',
         updatedAt = CURRENT_TIMESTAMP
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [deletedAt, String(req.user.id), id, adminId, storeId],
  );
  await syncEmployees({ tenant: { adminId, storeId } });

  res.json({
    success: true,
    deletedAt,
    purgeAt: new Date(Date.parse(deletedAt) + 30 * 24 * 60 * 60 * 1000).toISOString(),
    syncStatus: db.get(
      `SELECT syncStatus FROM local_employees
       WHERE id = ? AND adminId = ? AND storeId = ?`,
      [id, adminId, storeId],
    )?.syncStatus,
  });
});
