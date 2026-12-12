const asyncHandler = require("express-async-handler");
const { queryForStore } = require("../services/storeDatabase");
const { generateTarget } = require("../services/targetService");
const { calculateTrend } = require("../services/salesTrendService");

/* ================= AUTO TARGET ================= */
exports.generateAutoTarget = asyncHandler(async (req, res) => {
  const { period } = req.body;
  const admin_id = req.user.adminId || req.user.id;
  const store_id = req.user.storeId;
  if (!["daily", "weekly", "monthly"].includes(period)) {
    return res.status(400).json({ message: "Invalid target period" });
  }

  const dateGroup =
    period === "daily" ? "day" :
    period === "weekly" ? "week" :
    "month";

  const sales = await queryForStore(
    admin_id,
    store_id,
    `
    SELECT DATE_TRUNC($1, sale_date) as bucket,
           SUM(total) total
    FROM smartstock_sales
    WHERE admin_id=$2 AND store_id=$3 AND voided = false
    GROUP BY bucket
    ORDER BY bucket DESC
    LIMIT 8
    `,
    [dateGroup, admin_id, store_id]
  );

  const totals = sales.rows.map(r => Number(r.total));
  const avg =
    totals.reduce((a, b) => a + b, 0) / Math.max(totals.length, 1);

  const trend = calculateTrend(totals);

  const { target, growthFactor } = generateTarget({
    averageSales: avg,
    trendRate: trend,
    period,
  });

  const validFrom = new Date();
  const validTo = new Date();
  validTo.setDate(
    validTo.getDate() +
      (period === "daily" ? 1 : period === "weekly" ? 7 : 30)
  );

  const saved = await queryForStore(
    admin_id,
    store_id,
    `
    INSERT INTO smartstock_sales_targets
    (period, target_amount, baseline_avg, growth_factor,
     admin_id, store_id, valid_from, valid_to)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    RETURNING *
    `,
    [
      period,
      target,
      avg,
      growthFactor,
      admin_id,
      store_id,
      validFrom,
      validTo,
    ]
  );

  res.json(saved.rows[0]);
});

/* ================= GET ACTIVE TARGET ================= */
exports.getActiveTarget = asyncHandler(async (req, res) => {
  const { period } = req.params;
  const admin_id = req.user.adminId || req.user.id;
  const store_id = req.user.storeId;

  const target = await queryForStore(
    admin_id,
    store_id,
    `
    SELECT *
    FROM smartstock_sales_targets
    WHERE admin_id=$1 AND store_id=$2
      AND period=$3
      AND CURRENT_DATE BETWEEN valid_from AND valid_to
    ORDER BY generated_at DESC
    LIMIT 1
    `,
    [admin_id, store_id, period]
  );

  res.json(target.rows[0] || null);
});
