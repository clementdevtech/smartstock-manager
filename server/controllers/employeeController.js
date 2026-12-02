const asyncHandler = require("express-async-handler");
const { queryForStore } = require("../services/storeDatabase");

/* ================= CREATE ================= */
exports.createEmployee = asyncHandler(async (req, res) => {
  const { full_name, phone, email, position } = req.body;
  const admin_id = req.user.adminId || req.user.id;
  const store_id = req.user.storeId;

  const emp = await queryForStore(
    admin_id,
    store_id,
    `
    INSERT INTO smartstock_employees
    (full_name, phone, email, position, admin_id, store_id)
    VALUES ($1,$2,$3,$4,$5,$6)
    RETURNING *
    `,
    [full_name, phone, email, position, admin_id, store_id]
  );

  res.status(201).json(emp.rows[0]);
});

/* ================= GET ================= */
exports.getEmployees = asyncHandler(async (req, res) => {
  const admin_id = req.user.adminId || req.user.id;
  const store_id = req.user.storeId;

  const data = await queryForStore(
    admin_id,
    store_id,
    `
    SELECT *
    FROM smartstock_employees
    WHERE admin_id=$1 AND store_id=$2
    ORDER BY created_at DESC
    `,
    [admin_id, store_id]
  );

  res.json(data.rows);
});
