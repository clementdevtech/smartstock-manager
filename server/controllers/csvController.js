const asyncHandler = require("express-async-handler");
const { queryForStore } = require("../services/storeDatabase");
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

  const result = await queryForStore(
    admin_id,
    store_id,
    `SELECT * FROM ${map[type]} WHERE admin_id=$1 AND store_id=$2`,
    [admin_id, store_id]
  );
  const csv = toSafeCsv(result.rows);

  res.header("Content-Type", "text/csv");
  res.attachment(`${type}.csv`);
  res.send(csv);
});
