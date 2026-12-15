const asyncHandler = require("express-async-handler");
const { dbStatus } = require("../config/db");
const { queryForStore } = require("../services/storeDatabase");
const sqlite = require("../sqlite");
const syncEmployees = require("../sync/syncEmployees");
const toSafeCsv = require("../utils/csvExport");

function getTenant(req) {
  return {
    adminId: req.user.adminId || req.user.id,
    storeId: req.user.storeId,
  };
}

exports.financialSummary = asyncHandler(async (req, res) => {
  const { adminId, storeId } = req.user;
  const currentMonth = new Date().toISOString().slice(0, 7);
  const from = String(req.query.from || `${currentMonth}-01`);
  const to = String(req.query.to || new Date().toISOString().slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    res.status(400);
    throw new Error("Provide a valid date range");
  }

  const sales = sqlite.all(
    `SELECT currency,
       COALESCE(SUM(subtotal - discountAmount), 0) AS revenue,
       COALESCE(SUM(tax), 0) AS taxCollected,
       COALESCE(SUM(total), 0) AS grossReceipts,
       COALESCE(SUM(grossProfit), 0) AS grossProfit,
       COALESCE(SUM(amountPaid), 0) AS collected,
       COUNT(*) AS transactions
     FROM offline_sales
     WHERE adminId = ? AND storeId = ? AND COALESCE(deleted, 0) = 0
       AND DATE(createdAt) BETWEEN DATE(?) AND DATE(?)
     GROUP BY currency`,
    [adminId, storeId, from, to]
  );
  const expenses = sqlite.all(
    `SELECT currency, COALESCE(SUM(amount), 0) AS expenses
     FROM local_expenses
     WHERE adminId = ? AND storeId = ? AND paidAt IS NOT NULL
       AND DATE(paidAt) BETWEEN DATE(?) AND DATE(?)
     GROUP BY currency`,
    [adminId, storeId, from, to]
  );
  const supplierPayments = sqlite.all(
    `SELECT currency, COALESCE(SUM(amount), 0) AS supplierPayments
     FROM supplier_payments
     WHERE adminId = ? AND storeId = ? AND DATE(paidAt) BETWEEN DATE(?) AND DATE(?)
     GROUP BY currency`,
    [adminId, storeId, from, to]
  );
  const outstanding = sqlite.all(
    `SELECT currency, COALESCE(SUM(total - amountPaid), 0) AS receivables
     FROM offline_sales
     WHERE adminId = ? AND storeId = ? AND COALESCE(deleted, 0) = 0
       AND paymentStatus != 'paid'
     GROUP BY currency`,
    [adminId, storeId]
  );
  const dailySales = sqlite.all(
    `SELECT DATE(createdAt) AS date, currency,
       COALESCE(SUM(total), 0) AS revenue
     FROM offline_sales
     WHERE adminId = ? AND storeId = ? AND COALESCE(deleted, 0) = 0
       AND DATE(createdAt) BETWEEN DATE(?) AND DATE(?)
     GROUP BY DATE(createdAt), currency
     ORDER BY DATE(createdAt)`,
    [adminId, storeId, from, to]
  );
  const paymentBreakdown = sqlite.all(
    `SELECT currency, LOWER(paymentMethod) AS paymentMethod,
       COALESCE(SUM(amountPaid), 0) AS collected,
       COUNT(*) AS transactions
     FROM offline_sales
     WHERE adminId = ? AND storeId = ? AND COALESCE(deleted, 0) = 0
       AND DATE(createdAt) BETWEEN DATE(?) AND DATE(?)
     GROUP BY currency, LOWER(paymentMethod)
     ORDER BY currency, collected DESC`,
    [adminId, storeId, from, to]
  );

  const currencyCodes = new Set([
    ...sales.map((row) => row.currency || "KES"),
    ...expenses.map((row) => row.currency || "KES"),
    ...supplierPayments.map((row) => row.currency || "KES"),
    ...outstanding.map((row) => row.currency || "KES"),
  ]);
  const byCurrency = [...currencyCodes].map((currency) => {
    const sale = sales.find((row) => (row.currency || "KES") === currency) || {};
    const expense = expenses.find((row) => (row.currency || "KES") === currency) || {};
    const supplier = supplierPayments.find((row) => (row.currency || "KES") === currency) || {};
    const credit = outstanding.find((row) => (row.currency || "KES") === currency) || {};
    const grossProfit = Number(sale.grossProfit || 0);
    const paidExpenses = Number(expense.expenses || 0);
    return {
      currency,
      revenue: Number(sale.revenue || 0),
      taxCollected: Number(sale.taxCollected || 0),
      grossReceipts: Number(sale.grossReceipts || 0),
      collected: Number(sale.collected || 0),
      grossProfit,
      expenses: paidExpenses,
      netProfit: grossProfit - paidExpenses,
      supplierPayments: Number(supplier.supplierPayments || 0),
      cashFlow:
        Number(sale.collected || 0) -
        paidExpenses -
        Number(supplier.supplierPayments || 0),
      receivables: Number(credit.receivables || 0),
      transactions: Number(sale.transactions || 0),
    };
  });

  res.json({
    from,
    to,
    basis: "cash expenses; cost of goods recognized at sale",
    byCurrency,
    dailySales,
    paymentBreakdown,
  });
});

exports.topProducts = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);
  const currentMonth = new Date().toISOString().slice(0, 7);
  const from = String(req.query.from || `${currentMonth}-01`);
  const to = String(req.query.to || new Date().toISOString().slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    return res.status(400).json({ message: "Provide a valid date range" });
  }

  const { rows } = await queryForStore(
    adminId,
    storeId,
    `SELECT product->>'name' AS name,
            sale.currency,
            COALESCE(SUM((product->>'quantity')::numeric), 0) AS "unitsSold",
            COALESCE(SUM((product->>'total')::numeric), 0) AS revenue
     FROM smartstock_sales sale
     CROSS JOIN LATERAL jsonb_array_elements(sale.items) AS product
     WHERE sale.admin_id = $1 AND sale.store_id = $2
       AND sale.voided = false
       AND sale.sale_date >= $3::date
       AND sale.sale_date < $4::date + INTERVAL '1 day'
     GROUP BY product->>'name', sale.currency
     ORDER BY SUM((product->>'quantity')::numeric) DESC, revenue DESC
     LIMIT 10`,
    [adminId, storeId, from, to],
  );
  return res.json({ products: rows, from, to });
});

/* =====================================================
   📊 BALANCE SHEET (ANY DATE RANGE)
===================================================== */
exports.balanceSheet = asyncHandler(async (req, res) => {
  const { from, to } = req.query;
  const { adminId, storeId } = getTenant(req);

  let sales, expenses;

  try {
    sales = await queryForStore(
      adminId,
      storeId,
      `
      SELECT
        COALESCE(SUM(total),0) AS revenue,
        COALESCE(SUM(gross_profit),0) AS profit
      FROM smartstock_sales
      WHERE admin_id=$1 AND store_id=$2 AND voided = false
        AND sale_date >= $3::date
        AND sale_date < $4::date + INTERVAL '1 day'
      `,
      [adminId, storeId, from, to]
    );

    expenses = await queryForStore(
      adminId,
      storeId,
      `
      SELECT
        COALESCE(SUM(amount),0) AS expenses
      FROM smartstock_expenses
      WHERE admin_id=$1 AND store_id=$2
        AND paid_at IS NOT NULL
        AND paid_at >= $3::date
        AND paid_at < $4::date + INTERVAL '1 day'
      `,
      [adminId, storeId, from, to]
    );
  } catch (err) {
    return res.status(503).json({
      message: "Balance sheet unavailable (offline mode)",
    });
  }

  const revenue = Number(sales.rows[0].revenue);
  const profit = Number(sales.rows[0].profit);
  const totalExpenses = Number(expenses.rows[0].expenses);

  res.json({
    revenue,
    gross_profit: profit,
    total_expenses: totalExpenses,
    net_profit: profit - totalExpenses,
  });
});

/* =====================================================
   💰 CASH VS CREDIT ANALYSIS
===================================================== */
exports.cashVsCredit = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  let result;

  try {
    result = await queryForStore(
      adminId,
      storeId,
      `
      SELECT
        payment_status,
        SUM(total) AS total
      FROM smartstock_sales
      WHERE admin_id=$1 AND store_id=$2 AND voided = false
      GROUP BY payment_status
      `,
      [adminId, storeId]
    );
  } catch (err) {
    return res.status(503).json({
      paid: 0,
      credit: 0,
      pending: 0,
      offline: true,
    });
  }

  const data = {
    paid: 0,
    credit: 0,
    pending: 0,
  };

  result.rows.forEach(r => {
    data[r.payment_status] = Number(r.total);
  });

  res.json(data);
});

/* =====================================================
   👨‍💼 EMPLOYEE SALARY & ADVANCE TRACKING
===================================================== */
exports.employeeExpenseReport = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  let result;
  try {
    result = await queryForStore(
      adminId,
      storeId,
      `
      SELECT
        e.full_name,
        ex.expense_type,
        SUM(ex.amount) AS total_paid,
        MAX(ex.advance_balance) AS remaining_advance
      FROM smartstock_expenses ex
      LEFT JOIN smartstock_employees e
        ON e.id::text = ex.employee_id
        AND e.admin_id = ex.admin_id
        AND e.store_id = ex.store_id
      WHERE ex.admin_id=$1 AND ex.store_id=$2
      GROUP BY e.full_name, ex.expense_type
      `,
      [adminId, storeId]
    );
  } catch (err) {
    return res.status(503).json([]);
  }

  res.json(result.rows);
});

/* =====================================================
   🎯 TARGET VS ACTUAL (DAILY / WEEKLY / MONTHLY)
===================================================== */
exports.targetProgress = asyncHandler(async (req, res) => {
  const { period } = req.query;
  const { adminId, storeId } = getTenant(req);

  let interval;
  if (period === "daily") interval = "1 day";
  else if (period === "weekly") interval = "7 days";
  else if (period === "monthly") interval = "1 month";
  else {
    return res.status(400).json({ message: "Invalid period" });
  }

  try {
    // 🎯 Get target
    const targetRes = await queryForStore(
      adminId,
      storeId,
      `
      SELECT target_amount
      FROM smartstock_sales_targets
      WHERE admin_id=$1 AND store_id=$2 AND period=$3
      ORDER BY generated_at DESC
      LIMIT 1
      `,
      [adminId, storeId, period]
    );

    if (!targetRes.rows.length) {
      return res.json({
        actual: 0,
        target: 0,
        percent: 0,
        status: "no-target",
      });
    }

    // 📊 Get actual sales
    const actualRes = await queryForStore(
      adminId,
      storeId,
      `
      SELECT COALESCE(SUM(total),0) total
      FROM smartstock_sales
      WHERE admin_id=$1 AND store_id=$2 AND voided = false
        AND sale_date >= CURRENT_DATE - $3::interval
      `,
      [adminId, storeId, interval]
    );

    const actual = Number(actualRes.rows[0].total);
    const target = Number(targetRes.rows[0].target_amount);
    const percent = Math.min((actual / target) * 100, 100);

    return res.json({
      actual,
      target,
      percent: Math.round(percent),
      status:
        percent >= 100
          ? "achieved"
          : percent >= 80
          ? "on-track"
          : "behind",
    });
  } catch (err) {
    console.error("Target progress error:", err.message);

    return res.status(503).json({
      unavailable: true,
      message: "Reports temporarily unavailable",
    });
  }
});

/* =====================================================
   🔮 FORECAST NEXT 3 MONTHS (TREND BASED)
===================================================== */
exports.forecast = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  let history;
  try {
    history = await queryForStore(
      adminId,
      storeId,
      `
      SELECT
        DATE_TRUNC('month', sale_date) AS month,
        SUM(total) AS total
      FROM smartstock_sales
      WHERE admin_id=$1 AND store_id=$2 AND voided = false
      GROUP BY month
      ORDER BY month DESC
      LIMIT 6
      `,
      [adminId, storeId]
    );
  } catch (err) {
    return res.status(503).json([]);
  }

  const avg =
    history.rows.reduce((a, b) => a + Number(b.total), 0) /
    Math.max(history.rows.length, 1);

  const forecast = [1, 2, 3].map(m => ({
    month_offset: m,
    expected_sales: Math.round(avg * (1 + m * 0.05)),
  }));

  res.json(forecast);
});

/* =====================================================
   🚨 PROFIT LEAK DETECTOR
===================================================== */
exports.profitLeaks = asyncHandler(async (req, res) => {
  const { adminId, storeId } = getTenant(req);

  const leaks = [];

  try {
    const lowMargin = await queryForStore(
      adminId,
      storeId,
      `
      SELECT name, retail_price, wholesale_price
      FROM items
      WHERE admin_id=$1 AND store_id=$2 AND deleted = false
        AND retail_price < wholesale_price * 1.1
      `,
      [adminId, storeId]
    );

    if (lowMargin.rows.length) {
      leaks.push({
        type: "LOW_MARGIN",
        items: lowMargin.rows,
      });
    }

    const profitResult = await queryForStore(
      adminId,
      storeId,
      `SELECT COALESCE(SUM(gross_profit),0) AS gross_profit
       FROM smartstock_sales
       WHERE admin_id=$1 AND store_id=$2 AND voided = false`,
      [adminId, storeId]
    );
    const highExpenses = await queryForStore(
      adminId,
      storeId,
      `
      SELECT expense_type, SUM(amount) AS total
      FROM smartstock_expenses
      WHERE admin_id=$1 AND store_id=$2
      GROUP BY expense_type
      HAVING SUM(amount) > 0.4 * $3
      `,
      [adminId, storeId, Number(profitResult.rows[0].gross_profit)]
    );

    if (highExpenses.rows.length) {
      leaks.push({
        type: "HIGH_EXPENSE_RATIO",
        expenses: highExpenses.rows,
      });
    }
  } catch (err) {
    return res.status(503).json([]);
  }

  res.json(leaks);
});

/* =====================================================
   📁 CSV EXPORT (GENERIC)
===================================================== */
exports.exportCSV = asyncHandler(async (req, res) => {
  const { table } = req.params;
  const { adminId, storeId } = getTenant(req);

  const allowedTables = {
    sales: "smartstock_sales",
    expenses: "smartstock_expenses",
    employees: "smartstock_employees",
  };

  if (!allowedTables[table]) {
    res.status(400);
    throw new Error("Invalid export table");
  }

  let rows;
  if (table === "employees") {
    await syncEmployees({ tenant: { adminId, storeId } });
    rows = sqlite.all(
      `SELECT id, full_name, phone, email, position,
              adminId AS admin_id, storeId AS store_id, createdAt AS created_at
       FROM local_employees
       WHERE adminId = ? AND storeId = ? AND deletedAt IS NULL`,
      [String(adminId), String(storeId)]
    );
  } else {
    try {
      const result = await queryForStore(
        adminId,
        storeId,
        `SELECT * FROM ${allowedTables[table]}
         WHERE admin_id=$1 AND store_id=$2`,
        [adminId, storeId]
      );
      rows = result.rows;
    } catch (err) {
      return res.status(503).json({ message: "Export unavailable offline" });
    }
  }

  const csv = toSafeCsv(rows);

  res.header("Content-Type", "text/csv");
  res.attachment(`${table}.csv`);
  res.send(csv);
});


/* =====================================================
   🤖 AUTO-GENERATE SALES TARGETS
===================================================== */
exports.generateAutoTarget = asyncHandler(async (req, res) => {
  const { period } = req.body; // 'daily', 'weekly', 'monthly'
  const { adminId, storeId } = getTenant(req);

  if (!["daily", "weekly", "monthly"].includes(period)) {
    res.status(400);
    throw new Error("Invalid period. Must be 'daily', 'weekly', or 'monthly'");
  }

  // Determine interval
  let interval;
  if (period === "daily") interval = "1 day";
  else if (period === "weekly") interval = "7 days";
  else if (period === "monthly") interval = "1 month";

  // Decide whether to use local SQLite or Postgres
  const isOffline = !dbStatus().connected;

  let totalSales = 0;

  try {
    if (isOffline) {
      // Local SQLite
      const row = await sqlite.get(
        `SELECT COALESCE(SUM(total),0) AS total
         FROM offline_sales
        WHERE adminId=? AND storeId=?
          AND createdAt >= datetime('now', ?)`,
        [adminId, storeId, `-${interval}`]
      );
      totalSales = Number(row.total || 0);

      // Ensure local_sales_targets table exists
      await sqlite.run(`
        CREATE TABLE IF NOT EXISTS local_sales_targets (
          id INTEGER PRIMARY KEY,
          adminId TEXT NOT NULL,
          period TEXT NOT NULL,
          targetAmount REAL NOT NULL,
          generatedAt TEXT DEFAULT CURRENT_TIMESTAMP,
          syncStatus TEXT DEFAULT 'pending'
        );
      `);

      // Save target locally
      const insert = await sqlite.run(
        `INSERT INTO local_sales_targets (adminId, period, targetAmount)
         VALUES (?, ?, ?)`,
        [adminId, period, Math.round(totalSales * 1.1)]
      );

      return res.json({
        success: true,
        message: `Auto target generated locally for ${period}`,
        target: {
          id: insert.lastInsertRowid,
          adminId,
          period,
          targetAmount: Math.round(totalSales * 1.1),
        },
      });
    } else {
      // Online Postgres
      const salesRes = await queryForStore(
        adminId,
        storeId,
        `
        SELECT COALESCE(SUM(total),0) AS total
        FROM smartstock_sales
        WHERE admin_id=$1 AND store_id=$2 AND voided = false
          AND sale_date >= CURRENT_DATE - $3::interval
        `,
        [adminId, storeId, interval]
      );
      totalSales = Number(salesRes.rows[0].total);

      const targetAmount = Math.round(totalSales * 1.1);

      const validFrom = new Date();
      const validTo = new Date(validFrom);
      validTo.setDate(validTo.getDate() +
        (period === "daily" ? 1 : period === "weekly" ? 7 : 30));
      const insertRes = await queryForStore(
        adminId,
        storeId,
        `
        INSERT INTO smartstock_sales_targets (
          admin_id, store_id, period, target_amount, baseline_avg,
          growth_factor, valid_from, valid_to
        )
        VALUES ($1, $2, $3, $4, $5, 0.1, $6, $7)
        RETURNING *
        `,
        [adminId, storeId, period, targetAmount, totalSales, validFrom, validTo]
      );

      return res.json({
        success: true,
        message: `Auto target generated for ${period}`,
        target: insertRes.rows[0],
      });
    }
  } catch (err) {
    console.error("Error generating auto target:", err.message);
    return res.status(500).json({
      success: false,
      message: "Failed to generate auto target",
      error: err.message,
    });
  }
});
