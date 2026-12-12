const asyncHandler = require("express-async-handler");
const crypto = require("crypto");
const db = require("../sqlite");
const syncCustomers = require("../sync/syncCustomers");
const { dbStatus } = require("../config/db");

function getTenant(req) {
  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId || "default-store";
  if (!adminId) {
    throw Object.assign(new Error("An account is required to manage customers"), { statusCode: 400 });
  }
  return { adminId: String(adminId), storeId: String(storeId) };
}

function normalizeCustomer(body, current = {}) {
  const name = String(body.name ?? current.name ?? "").trim();
  const phoneValue = body.phone === undefined ? current.phone : body.phone;
  const emailValue = body.email === undefined ? current.email : body.email;
  const notesValue = body.notes === undefined ? current.notes : body.notes;
  const phone = String(phoneValue || "").trim();
  const email = String(emailValue || "").trim().toLowerCase();
  const notes = String(notesValue || "").trim();

  if (!name || name.length > 160) {
    throw Object.assign(new Error("Customer name is required and must be 160 characters or fewer"), { statusCode: 400 });
  }
  if (phone.length > 40) {
    throw Object.assign(new Error("Phone number must be 40 characters or fewer"), { statusCode: 400 });
  }
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw Object.assign(new Error("Enter a valid email address"), { statusCode: 400 });
  }
  if (notes.length > 1000) {
    throw Object.assign(new Error("Notes must be 1000 characters or fewer"), { statusCode: 400 });
  }

  return {
    name,
    phone: phone || null,
    email: email || null,
    notes: notes || null,
  };
}

function parseSale(sale) {
  return {
    ...sale,
    totalAmount: Number(sale.total),
    items: JSON.parse(sale.items || "[]"),
  };
}

const listCustomers = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  if (dbStatus().connected) {
    await syncCustomers({ tenant });
  }

  const search = String(req.query.search || "").trim().slice(0, 100);
  const like = `%${search}%`;
  const customers = db.all(
    `SELECT c.id, c.name, c.phone, c.email, c.notes, c.createdAt, c.updatedAt,
            COUNT(s.id) AS purchaseCount,
            COALESCE(SUM(s.total), 0) AS lifetimeSpend,
            MAX(s.createdAt) AS lastVisit
     FROM local_customers c
     LEFT JOIN offline_sales s
       ON s.customerId = c.id AND s.adminId = c.adminId AND s.storeId = c.storeId
       AND COALESCE(s.deleted, 0) = 0
     WHERE c.adminId = ? AND c.storeId = ? AND c.deleted = 0
       AND (? = '' OR c.name LIKE ? OR COALESCE(c.phone, '') LIKE ? OR COALESCE(c.email, '') LIKE ?)
     GROUP BY c.id
     ORDER BY c.name COLLATE NOCASE
     LIMIT 500`,
    [tenant.adminId, tenant.storeId, search, like, like, like]
  );
  res.json(customers);
});

const createCustomer = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const customer = normalizeCustomer(req.body || {});
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.run(
    `INSERT INTO local_customers (
       id, name, phone, email, notes, adminId, storeId, syncStatus, createdAt, updatedAt
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    [id, customer.name, customer.phone, customer.email, customer.notes,
      tenant.adminId, tenant.storeId, now, now]
  );

  if (dbStatus().connected) {
    await syncCustomers({ tenant });
  }

  const created = db.get(
    `SELECT id, name, phone, email, notes, createdAt, updatedAt
     FROM local_customers WHERE id = ? AND adminId = ? AND storeId = ?`,
    [id, tenant.adminId, tenant.storeId]
  );
  res.status(201).json(created);
});

const updateCustomer = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const existing = db.get(
    `SELECT * FROM local_customers
     WHERE id = ? AND adminId = ? AND storeId = ? AND deleted = 0`,
    [req.params.id, tenant.adminId, tenant.storeId]
  );
  if (!existing) {
    res.status(404);
    throw new Error("Customer not found");
  }

  const customer = normalizeCustomer(req.body || {}, existing);
  const now = new Date().toISOString();
  db.run(
    `UPDATE local_customers
     SET name = ?, phone = ?, email = ?, notes = ?, updatedAt = ?,
         syncStatus = 'pending', retryCount = 0
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [customer.name, customer.phone, customer.email, customer.notes, now,
      req.params.id, tenant.adminId, tenant.storeId]
  );

  if (dbStatus().connected) {
    await syncCustomers({ tenant });
  }

  res.json(db.get(
    `SELECT id, name, phone, email, notes, createdAt, updatedAt
     FROM local_customers WHERE id = ? AND adminId = ? AND storeId = ?`,
    [req.params.id, tenant.adminId, tenant.storeId]
  ));
});

const getCustomerHistory = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const customer = db.get(
    `SELECT id, name, phone, email, notes, createdAt, updatedAt
     FROM local_customers
     WHERE id = ? AND adminId = ? AND storeId = ? AND deleted = 0`,
    [req.params.id, tenant.adminId, tenant.storeId]
  );
  if (!customer) {
    res.status(404);
    throw new Error("Customer not found");
  }

  const sales = db.all(
    `SELECT * FROM offline_sales
     WHERE customerId = ? AND adminId = ? AND storeId = ? AND COALESCE(deleted, 0) = 0
     ORDER BY createdAt DESC
     LIMIT 100`,
    [customer.id, tenant.adminId, tenant.storeId]
  ).map(parseSale);

  res.json({
    customer,
    sales,
    summary: {
      purchaseCount: sales.length,
      lifetimeSpend: sales.reduce((total, sale) => total + Number(sale.total || 0), 0),
      lastVisit: sales[0]?.createdAt || null,
    },
  });
});

module.exports = {
  listCustomers,
  createCustomer,
  updateCustomer,
  getCustomerHistory,
};
