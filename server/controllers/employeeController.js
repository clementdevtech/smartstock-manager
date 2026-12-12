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
     WHERE adminId = ? AND storeId = ?
     ORDER BY createdAt DESC`,
    [adminId, storeId]
  );

  res.json(employees);
});
