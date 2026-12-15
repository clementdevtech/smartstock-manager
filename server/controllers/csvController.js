const asyncHandler = require("express-async-handler");
const { queryForStore } = require("../services/storeDatabase");
const db = require("../sqlite");
const syncEmployees = require("../sync/syncEmployees");
const toSafeCsv = require("../utils/csvExport");

/* ================= EXPORT ================= */
exports.exportCSV = asyncHandler(async (req, res) => {
  const { type } = req.params;
  const admin_id = req.user.adminId || req.user.id;
  const store_id = req.user.storeId;

  const map = {
    sales: "smartstock_sales",
    expenses: "smartstock_expenses",
    employees: "smartstock_employees",
  };

  if (!map[type]) {
    return res.status(400).json({ message: "Unsupported export type" });
  }

  let rows;
  if (type === "employees") {
    await syncEmployees({ tenant: { adminId: String(admin_id), storeId: String(store_id) } });
    rows = db.all(
        `SELECT id, full_name, phone, email, position,
                adminId AS admin_id, storeId AS store_id, createdAt AS created_at
         FROM local_employees
         WHERE adminId = ? AND storeId = ? AND deletedAt IS NULL`,
        [String(admin_id), String(store_id)]
    );
  } else {
    rows = (await queryForStore(
        admin_id,
        store_id,
        `SELECT * FROM ${map[type]} WHERE admin_id=$1 AND store_id=$2`,
        [admin_id, store_id]
      )).rows;
  }
  const csv = toSafeCsv(rows);

  res.header("Content-Type", "text/csv");
  res.attachment(`${type}.csv`);
  res.send(csv);
});
