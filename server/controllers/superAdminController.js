const bcrypt = require("bcryptjs");
const asyncHandler = require("express-async-handler");
const { query, getPool } = require("../config/db");
const generateProductKey = require("../utils/generateProductKey");
const { dbStatus } = require("../config/db");
const { queryForStore } = require("../services/storeDatabase");

const createProductKey = asyncHandler(async (_req, res) => {
  const productKey = generateProductKey();

  await query(
    `INSERT INTO product_keys (key, used, assigned_email)
     VALUES ($1, false, NULL)`,
    [productKey]
  );

  res.status(201).json({ productKey });
});

const listProductKeys = asyncHandler(async (req, res) => {
  const rawPage = req.query.page == null ? 1 : Number(req.query.page);
  const rawPageSize = req.query.pageSize == null ? 10 : Number(req.query.pageSize);
  const status = String(req.query.status || "all").toLowerCase();
  if (
    !Number.isInteger(rawPage) || rawPage < 1 ||
    !Number.isInteger(rawPageSize) || rawPageSize < 1 ||
    !["all", "available", "active"].includes(status)
  ) {
    return res.status(400).json({ message: "Invalid product-key pagination or status" });
  }

  const pageSize = Math.min(rawPageSize, 50);
  const conditions = status === "available"
    ? "WHERE pk.used = false"
    : status === "active"
      ? "WHERE COALESCE(lu.activated, false) = true"
      : "";
  const join = `
    FROM product_keys pk
    LEFT JOIN licensed_users lu
      ON LOWER(lu.email) = LOWER(pk.assigned_email)
      AND lu.product_key = pk.key
  `;
  const countResult = await query(
    `SELECT COUNT(*)::int AS total ${join} ${conditions}`
  );
  const total = Number(countResult.rows[0]?.total || 0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(rawPage, pageCount);
  const offset = (page - 1) * pageSize;
  const result = await query(
    `SELECT pk.key AS id, pk.key, pk.used,
            pk.assigned_email AS "assignedEmail",
            COALESCE(lu.activated, false) AS active,
            lu.activated_at AS "activatedAt"
     ${join}
     ${conditions}
     ORDER BY pk.key DESC
     LIMIT $1 OFFSET $2`,
    [pageSize, offset]
  );

  res.json({ keys: result.rows, page, pageSize, pageCount, total, status });
});

const createAdmin = asyncHandler(async (req, res) => {
  const { email, password, storeName, phone, storeLocation = "" } = req.body || {};
  if (
    typeof email !== "string" ||
    typeof storeName !== "string" ||
    typeof storeLocation !== "string" ||
    (phone != null && typeof phone !== "string") ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
    storeName.trim().length === 0 ||
    storeLocation.length > 500 ||
    (password != null && password !== "" &&
      (typeof password !== "string" || password.length < 12 || password.length > 128))
  ) {
    return res.status(400).json({
      message: "Provide a valid administrator email, store name, optional location, and a 12–128 character password for new administrators",
    });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedStoreName = storeName.trim();
  const normalizedLocation = storeLocation.trim();
  const client = await getPool().connect();

  try {
    await client.query("BEGIN");

    const existing = await client.query(
      `SELECT id, name, email, role, deleted_at
       FROM users
       WHERE LOWER(email) = $1
       LIMIT 1
       FOR UPDATE`,
      [normalizedEmail],
    );
    let admin = existing.rows[0] || null;
    let productKey = null;
    const reusedAdmin = Boolean(admin);

    if (admin?.deleted_at) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        message: "That administrator is in the 30-day recovery period. Restore the account before adding a store.",
      });
    }

    if (admin && String(admin.role).toLowerCase() !== "admin") {
      await client.query("ROLLBACK");
      return res.status(409).json({
        message: "That email belongs to a non-administrator account. Use a different email.",
      });
    }

    if (!admin) {
      if (typeof password !== "string" || password.length < 12 || password.length > 128) {
        await client.query("ROLLBACK");
        return res.status(400).json({
          message: "A new administrator requires a 12–128 character initial password.",
        });
      }
      const hashedPassword = await bcrypt.hash(password, 12);
      productKey = generateProductKey();
      await client.query(
        `INSERT INTO product_keys (key, used, assigned_email)
         VALUES ($1, true, $2)`,
        [productKey, normalizedEmail]
      );
      const userResult = await client.query(
        `INSERT INTO users (name, email, phone, password, role)
         VALUES ($1, $2, $3, $4, 'admin')
         RETURNING id, name, email, role`,
        [normalizedStoreName, normalizedEmail, phone?.trim() || null, hashedPassword]
      );
      admin = userResult.rows[0];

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
    }

    const storeResult = await client.query(
      `INSERT INTO stores (name, admin_id)
       VALUES ($1, $2)
       RETURNING id`,
      [normalizedStoreName, admin.id]
    );
    const storeId = storeResult.rows[0].id;

    await client.query(
      `INSERT INTO business_settings
         (store_id, admin_id, name, address, phone, email, currency, tax_rate)
       VALUES ($1, $2, $3, $4, '', '', $5, $6)`,
      [storeId, admin.id, normalizedStoreName, normalizedLocation, "USD", 0.15]
    );

    await client.query("COMMIT");

    return res.status(201).json({
      admin: { ...admin, storeId },
      store: { id: storeId, name: normalizedStoreName, location: normalizedLocation },
      reusedAdmin,
      productKey,
    });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (err.code === "23505") {
      return res.status(409).json({ message: "An account already uses that email" });
    }
    throw err;
  } finally {
    client.release();
  }
});

const getPlatformStatus = asyncHandler(async (_req, res) => {
  await query(`
    CREATE TABLE IF NOT EXISTS smartstock_account_activity (
      user_id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      surface TEXT NOT NULL DEFAULT 'other',
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const { rows: admins } = await query(`
    SELECT u.id::text AS "adminId", u.name, u.email,
           s.id::text AS "storeId", s.name AS "storeName",
           a.surface, a.last_seen_at AS "lastSeenAt",
           COALESCE(a.last_seen_at > NOW() - INTERVAL '90 seconds', false) AS online
    FROM users u
    LEFT JOIN stores s ON s.admin_id::text = u.id::text
    LEFT JOIN smartstock_account_activity a
      ON a.admin_id = u.id::text AND a.store_id = s.id::text
    WHERE LOWER(u.role) = 'admin' AND u.deleted_at IS NULL
    ORDER BY u.name, s.name
  `);

  const storesResult = await query("SELECT COUNT(*)::int AS count FROM stores");
  const storeCount = storesResult.rows[0]?.count || 0;
  const salesByCurrency = new Map();
  const paymentsByMethod = new Map();
  const productsByCurrency = new Map();
  const salesAnalyticsUnavailableStores = [];

  for (const store of admins.filter((admin) => admin.storeId)) {
    try {
      const [analyticsResult, paymentResult, productsResult] = await Promise.all([
        queryForStore(store.adminId, store.storeId, `
          SELECT currency,
                 COUNT(*)::int AS transactions,
                 COALESCE(SUM(total), 0)::text AS sales,
                 COALESCE(SUM(amount_paid), 0)::text AS collected
          FROM smartstock_sales
          WHERE admin_id = $1 AND store_id = $2 AND voided = false
            AND sale_date >= date_trunc('month', NOW())
          GROUP BY currency
        `, [store.adminId, store.storeId]),
        queryForStore(store.adminId, store.storeId, `
          SELECT currency,
                 LOWER(payment_method) AS "paymentMethod",
                 COUNT(*)::int AS transactions,
                 COALESCE(SUM(amount_paid), 0)::text AS collected
          FROM smartstock_sales
          WHERE admin_id = $1 AND store_id = $2 AND voided = false
            AND sale_date >= date_trunc('month', NOW())
          GROUP BY currency, LOWER(payment_method)
        `, [store.adminId, store.storeId]),
        queryForStore(store.adminId, store.storeId, `
          SELECT product->>'name' AS name,
                 SUM((product->>'quantity')::numeric) AS units_sold,
                 SUM((product->>'total')::numeric) AS sales_total,
                 s.currency
          FROM smartstock_sales s
          CROSS JOIN LATERAL jsonb_array_elements(s.items) AS product
          WHERE s.admin_id = $1 AND s.store_id = $2 AND s.voided = false
          GROUP BY product->>'name', s.currency
        `, [store.adminId, store.storeId]),
      ]);

      for (const row of analyticsResult.rows) {
        const currency = row.currency || "KES";
        const current = salesByCurrency.get(currency) || {
          currency, transactions: 0, sales: 0, collected: 0,
        };
        current.transactions += Number(row.transactions);
        current.sales += Number(row.sales);
        current.collected += Number(row.collected);
        salesByCurrency.set(currency, current);
      }

      for (const row of paymentResult.rows) {
        const key = `${row.currency}:${row.paymentMethod}`;
        const current = paymentsByMethod.get(key) || {
          currency: row.currency,
          paymentMethod: row.paymentMethod,
          transactions: 0,
          collected: 0,
        };
        current.transactions += Number(row.transactions);
        current.collected += Number(row.collected);
        paymentsByMethod.set(key, current);
      }

      for (const row of productsResult.rows) {
        const key = `${row.currency}:${row.name}`;
        const current = productsByCurrency.get(key) || {
          name: row.name,
          currency: row.currency,
          units_sold: 0,
          sales_total: 0,
        };
        current.units_sold += Number(row.units_sold || 0);
        current.sales_total += Number(row.sales_total || 0);
        productsByCurrency.set(key, current);
      }
    } catch (error) {
      salesAnalyticsUnavailableStores.push(store.storeId);
      console.warn(`Platform sales analytics unavailable for store ${store.storeId}:`, error.message);
    }
  }

  const monthSalesByCurrency = [...salesByCurrency.values()]
    .sort((a, b) => a.currency.localeCompare(b.currency));
  const monthPaymentsByMethod = [...paymentsByMethod.values()]
    .sort((a, b) => a.currency.localeCompare(b.currency) || b.collected - a.collected);
  const topProducts = [...productsByCurrency.values()]
    .sort((a, b) => b.units_sold - a.units_sold)
    .slice(0, 10);
  const adminAccountMap = new Map();
  for (const admin of admins) {
    let account = adminAccountMap.get(admin.adminId);
    if (!account) {
      account = {
        adminId: admin.adminId,
        name: admin.name,
        email: admin.email,
        stores: [],
        lastSeenAt: admin.lastSeenAt || null,
        online: Boolean(admin.online),
      };
      adminAccountMap.set(admin.adminId, account);
    }
    if (
      admin.storeId &&
      !account.stores.some((store) => store.storeId === admin.storeId)
    ) {
      account.stores.push({
        storeId: admin.storeId,
        storeName: admin.storeName,
      });
    }
    if (admin.lastSeenAt && (
      !account.lastSeenAt ||
      new Date(admin.lastSeenAt) > new Date(account.lastSeenAt)
    )) {
      account.lastSeenAt = admin.lastSeenAt;
    }
    account.online ||= Boolean(admin.online);
  }
  const adminAccounts = [...adminAccountMap.values()]
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  const adminCount = adminAccounts.length;
  const onlineAdmins = adminAccounts.filter((admin) => admin.online).length;

  res.json({
    databaseConnected: dbStatus().connected,
    storeCount,
    adminCount,
    monthSalesByCurrency,
    monthPaymentsByMethod,
    onlineAdmins,
    adminAccounts,
    admins,
    topProducts,
    salesAnalyticsPartial: salesAnalyticsUnavailableStores.length > 0,
    salesAnalyticsUnavailableStores,
    checkedAt: new Date().toISOString(),
  });
});

module.exports = {
  createProductKey,
  listProductKeys,
  createAdmin,
  getPlatformStatus,
};
