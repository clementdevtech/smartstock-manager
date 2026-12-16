const asyncHandler = require("express-async-handler");
const crypto = require("crypto");
const db = require("../sqlite");
const { dbStatus } = require("../config/db");
const syncCustomerCredit = require("../sync/syncCustomerCredit");

const PAYMENT_METHODS = ["cash", "mpesa", "bank", "card", "other"];
const MAX_LATE_INCIDENTS = 3;

function getTenant(req) {
  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId || "default-store";
  if (!adminId) {
    throw Object.assign(new Error("An account is required to manage customer credit"), { statusCode: 400 });
  }
  return { adminId: String(adminId), storeId: String(storeId) };
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

function money(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function validateDueDate(value) {
  const dueDate = String(value || "").trim();
  const parsed = new Date(`${dueDate}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== dueDate) {
    throw Object.assign(new Error("Enter a valid due date"), { statusCode: 400 });
  }
  return dueDate;
}

function normalizeAccount(body, current = {}) {
  const name = String(body.name ?? current.name ?? "").trim();
  const phone = String(body.phone ?? current.phone ?? "").trim();
  const idNumber = String(body.idNumber ?? current.idNumber ?? "")
    .replace(/\s+/g, "")
    .toUpperCase();
  const dueDate = validateDueDate(body.dueDate ?? current.dueDate);
  const rawBalance = body.balance ?? current.balance;
  const balance = money(rawBalance);

  if (!name || name.length > 160) {
    throw Object.assign(new Error("Customer name is required and must be 160 characters or fewer"), { statusCode: 400 });
  }
  if (!phone || phone.length > 40) {
    throw Object.assign(new Error("A valid customer phone number is required"), { statusCode: 400 });
  }
  if (!idNumber || idNumber.length > 80) {
    throw Object.assign(new Error("A valid customer ID number is required"), { statusCode: 400 });
  }
  if (!Number.isFinite(Number(rawBalance)) || balance < 0) {
    throw Object.assign(new Error("Balance must be a non-negative amount"), { statusCode: 400 });
  }

  return { name, phone, idNumber, balance, dueDate };
}

function parseAccount(account) {
  const overdue = Number(account.balance) > 0 && Boolean(account.overdueEpisodeOpen);
  return {
    ...account,
    balance: Number(account.balance),
    items: JSON.parse(account.items || "[]"),
    lateIncidentCount: Number(account.lateIncidentCount),
    flag: Number(account.permanentRed) || Number(account.lateIncidentCount) >= MAX_LATE_INCIDENTS
      ? "permanent_red"
      : overdue ? "temporary_red" : "green",
  };
}

function parseEvent(event) {
  return {
    ...event,
    amount: event.amount === null ? null : Number(event.amount),
    balanceBefore: event.balanceBefore === null ? null : Number(event.balanceBefore),
    balanceAfter: event.balanceAfter === null ? null : Number(event.balanceAfter),
    changes: event.changes ? JSON.parse(event.changes) : null,
  };
}

function normalizeRequestedItems(value) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 100) {
    throw Object.assign(new Error("Provide no more than 100 credit items"), { statusCode: 400 });
  }
  const quantities = new Map();
  for (const line of value) {
    const itemId = String(line?.itemId || "").trim();
    const quantity = Number(line?.quantity);
    if (!itemId || itemId.length > 160 || !Number.isFinite(quantity) || quantity <= 0) {
      throw Object.assign(new Error("Each credit item needs a product and positive quantity"), { statusCode: 400 });
    }
    quantities.set(itemId, (quantities.get(itemId) || 0) + quantity);
  }
  return [...quantities.entries()].map(([itemId, quantity]) => ({ itemId, quantity }));
}

function snapshotCreditItems(requestedItems, tenant) {
  return requestedItems.map((requested) => {
    const item = db.get(
      `SELECT * FROM local_items
       WHERE (postgres_id = ? OR CAST(id AS TEXT) = ? OR sku = ?)
         AND adminId = ? AND storeId = ? AND deleted = 0
       ORDER BY CASE
         WHEN postgres_id = ? THEN 0
         WHEN CAST(id AS TEXT) = ? THEN 1
         ELSE 2
       END
       LIMIT 1`,
      [requested.itemId, requested.itemId, requested.itemId,
        tenant.adminId, tenant.storeId, requested.itemId, requested.itemId]
    );
    if (!item) {
      throw Object.assign(new Error(`Product not found in this store: ${requested.itemId}`), { statusCode: 404 });
    }
    const quantity = Number(requested.quantity);
    const stock = Number(item.quantity);
    const minimum = Number(item.min_sale_qty || 1);
    const step = Number(item.sale_step || 1);
    const stepCount = (quantity - minimum) / step;
    if (quantity < minimum - 1e-8 || Math.abs(stepCount - Math.round(stepCount)) > 1e-8) {
      throw Object.assign(new Error(`${item.name} quantity must follow its minimum and sale step`), { statusCode: 400 });
    }
    if (!Number.isFinite(stock) || quantity > stock) {
      throw Object.assign(new Error(`Insufficient stock for ${item.name}`), { statusCode: 409 });
    }
    const unitPrice = money(item.retail_price || 0);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw Object.assign(new Error(`Invalid retail price for ${item.name}`), { statusCode: 400 });
    }
    return {
      itemId: item.postgres_id || String(item.id),
      localItemId: item.id,
      name: item.name,
      sku: item.sku,
      barcode: item.barcode || null,
      quantity,
      unit: item.selling_unit || item.stock_unit || "pcs",
      unitPrice,
      total: money(unitPrice * quantity),
    };
  });
}

function deductCreditItems(items, { accountId, eventId, tenant, userId }) {
  const timestamp = new Date().toISOString();
  items.forEach((item, index) => {
    const changed = db.run(
      `UPDATE local_items
       SET quantity = quantity - ?, updatedAt = ?, syncStatus = 'pending'
       WHERE id = ? AND adminId = ? AND storeId = ? AND deleted = 0 AND quantity >= ?`,
      [item.quantity, timestamp, item.localItemId,
        tenant.adminId, tenant.storeId, item.quantity]
    );
    if (changed.changes !== 1) {
      throw Object.assign(new Error(`Inventory changed; insufficient stock for ${item.name}`), { statusCode: 409 });
    }
    db.run(
      `INSERT INTO stock_movements (
         movementId, itemId, movementType, quantity, referenceId, notes,
         adminId, storeId, createdBy
       ) VALUES (?, ?, 'credit', ?, ?, ?, ?, ?, ?)`,
       [`${eventId}:${index + 1}`, item.localItemId, -item.quantity, null,
        `Customer credit ${accountId} · ${item.name}`,
        tenant.adminId, tenant.storeId, userId || null]
    );
  });
}

function insertEvent({
  id = crypto.randomUUID(),
  accountId,
  eventType,
  amount = null,
  balanceBefore = null,
  balanceAfter = null,
  paymentMethod = null,
  reference = null,
  reason = null,
  changes = null,
  tenant,
  userId,
  createdAt = new Date().toISOString(),
}) {
  db.run(
    `INSERT INTO customer_credit_events (
       id, accountId, eventType, amount, balanceBefore, balanceAfter,
       paymentMethod, reference, reason, changes, storeId, adminId,
       createdBy, createdAt
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, accountId, eventType, amount, balanceBefore, balanceAfter,
      paymentMethod, reference, reason, changes ? JSON.stringify(changes) : null,
      tenant.storeId, tenant.adminId, userId || null, createdAt]
  );
  return id;
}

function accrueOverdueIncidents(tenant, userId) {
  const today = todayUtc();
  db.transaction(() => {
    const overdue = db.all(
      `SELECT * FROM customer_credit_accounts
       WHERE adminId = ? AND storeId = ? AND balance > 0 AND dueDate < ?
         AND overdueEpisodeOpen = 0`,
      [tenant.adminId, tenant.storeId, today]
    );

    for (const account of overdue) {
      const updated = db.run(
        `UPDATE customer_credit_accounts
         SET lateIncidentCount = lateIncidentCount + 1,
             overdueEpisodeOpen = 1,
             permanentRed = CASE WHEN lateIncidentCount + 1 >= ? THEN 1 ELSE permanentRed END,
             updatedAt = ?, syncStatus = 'pending', retryCount = 0
         WHERE id = ? AND adminId = ? AND storeId = ?
           AND balance > 0 AND overdueEpisodeOpen = 0`,
        [MAX_LATE_INCIDENTS, new Date().toISOString(), account.id,
          tenant.adminId, tenant.storeId]
      );
      if (updated.changes) {
        insertEvent({
          accountId: account.id,
          eventType: "overdue",
          balanceBefore: Number(account.balance),
          balanceAfter: Number(account.balance),
          reason: "Unpaid balance passed its due date",
          tenant,
          userId,
        });
      }
    }
  });
}

async function syncTenant(tenant) {
  if (!dbStatus().connected) return;
  try {
    await syncCustomerCredit({ tenant, database: db });
  } catch (error) {
    console.warn("Customer credit sync deferred:", error.message);
  }
}

function findAccount(id, tenant) {
  return db.get(
    `SELECT * FROM customer_credit_accounts
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [id, tenant.adminId, tenant.storeId]
  );
}

const listCustomerCredit = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  await syncTenant(tenant);
  accrueOverdueIncidents(tenant, req.user.id);
  await syncTenant(tenant);

  const accounts = db.all(
    `SELECT * FROM customer_credit_accounts
     WHERE adminId = ? AND storeId = ?
     ORDER BY CASE WHEN balance > 0 THEN 0 ELSE 1 END, dueDate ASC, name COLLATE NOCASE
     LIMIT 500`,
    [tenant.adminId, tenant.storeId]
  );
  res.json(accounts.map((account) => parseAccount(account)));
});

const createCustomerCredit = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const body = req.body || {};
  const requestedItems = normalizeRequestedItems(body.items);
  const details = normalizeAccount({
    ...body,
    balance: requestedItems.length ? 0 : body.balance,
  });
  if (!requestedItems.length && details.balance <= 0) {
    res.status(400);
    throw new Error("Initial balance must be greater than zero");
  }
  const request = {
    name: details.name,
    phone: details.phone,
    idNumber: details.idNumber,
    dueDate: details.dueDate,
    manualBalance: requestedItems.length ? null : details.balance,
    items: requestedItems,
  };
  const id = body.creditId || crypto.randomUUID();
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    res.status(400);
    throw new Error("Credit account ID must be a UUID");
  }
  const replay = findAccount(id, tenant);
  if (replay) {
    const creationEvent = db.get(
      `SELECT changes FROM customer_credit_events
       WHERE accountId = ? AND adminId = ? AND storeId = ? AND eventType = 'created'
       ORDER BY createdAt LIMIT 1`,
      [id, tenant.adminId, tenant.storeId]
    );
    const savedChanges = creationEvent?.changes ? JSON.parse(creationEvent.changes) : {};
    const savedRequest = savedChanges.request || {
      name: savedChanges.name,
      phone: savedChanges.phone,
      idNumber: savedChanges.idNumber,
      dueDate: savedChanges.dueDate,
      manualBalance: savedChanges.balance,
      items: [],
    };
    if (JSON.stringify(savedRequest) !== JSON.stringify(request)) {
      res.status(409);
      throw new Error("Credit account ID was already used with different details");
    }
    return res.json({ ...parseAccount(replay), replayed: true });
  }
  const duplicate = db.get(
    `SELECT id FROM customer_credit_accounts
     WHERE adminId = ? AND storeId = ? AND idNumber = ?`,
    [tenant.adminId, tenant.storeId, details.idNumber]
  );
  if (duplicate) {
    res.status(409);
    throw new Error("A credit account already exists for this customer ID");
  }
  const now = new Date().toISOString();
  const eventId = crypto.randomUUID();
  db.transaction(() => {
    const snapshots = snapshotCreditItems(requestedItems, tenant);
    const itemTotal = money(snapshots.reduce((sum, item) => sum + item.total, 0));
    if (requestedItems.length && itemTotal <= 0) {
      throw Object.assign(new Error("Credit items must have a positive total"), { statusCode: 400 });
    }
    const account = { ...details, balance: requestedItems.length ? itemTotal : details.balance };
    if (account.balance <= 0) {
      throw Object.assign(new Error("Initial balance must be greater than zero"), { statusCode: 400 });
    }
    db.run(
      `INSERT INTO customer_credit_accounts (
         id, name, phone, idNumber, balance, dueDate, items, storeId, adminId,
         createdBy, createdAt, updatedAt
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, account.name, account.phone, account.idNumber, account.balance,
        account.dueDate, JSON.stringify(snapshots), tenant.storeId, tenant.adminId,
        req.user.id || null, now, now]
    );
    if (snapshots.length) {
      deductCreditItems(snapshots, { accountId: id, eventId, tenant, userId: req.user.id });
    }
    insertEvent({
      id: eventId,
      accountId: id,
      eventType: "created",
      balanceBefore: 0,
      balanceAfter: account.balance,
      reason: "Customer credit account created",
      changes: { request, items: snapshots },
      tenant,
      userId: req.user.id,
      createdAt: now,
    });
    return account;
  });
  accrueOverdueIncidents(tenant, req.user.id);
  await syncTenant(tenant);
  res.status(201).json(parseAccount(findAccount(id, tenant)));
});

const updateCustomerCredit = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const body = req.body || {};
  accrueOverdueIncidents(tenant, req.user.id);
  const existing = findAccount(req.params.accountId, tenant);
  if (!existing) {
    res.status(404);
    throw new Error("Customer credit account not found");
  }
  const updated = normalizeAccount(body, existing);
  const reason = String(body.reason || "").trim();
  const balanceChanged = money(existing.balance) !== updated.balance;
  if (balanceChanged && (!reason || reason.length > 500)) {
    res.status(400);
    throw new Error("Provide a reason of 500 characters or fewer when changing the balance");
  }

  const duplicate = db.get(
    `SELECT id FROM customer_credit_accounts
     WHERE adminId = ? AND storeId = ? AND idNumber = ? AND id != ?`,
    [tenant.adminId, tenant.storeId, updated.idNumber, existing.id]
  );
  if (duplicate) {
    res.status(409);
    throw new Error("Another credit account already uses this customer ID");
  }

  const changes = {};
  for (const field of ["name", "phone", "idNumber", "balance", "dueDate"]) {
    if (String(existing[field]) !== String(updated[field])) {
      changes[field] = { from: existing[field], to: updated[field] };
    }
  }
  if (!Object.keys(changes).length) return res.json(parseAccount(existing));

  const now = new Date().toISOString();
  db.transaction(() => {
    db.run(
      `UPDATE customer_credit_accounts
       SET name = ?, phone = ?, idNumber = ?, balance = ?, dueDate = ?,
           overdueEpisodeOpen = CASE WHEN ? = 0 THEN 0 ELSE overdueEpisodeOpen END,
           updatedAt = ?, syncStatus = 'pending', retryCount = 0
       WHERE id = ? AND adminId = ? AND storeId = ?`,
      [updated.name, updated.phone, updated.idNumber, updated.balance,
         updated.dueDate, updated.balance, now, existing.id,
         tenant.adminId, tenant.storeId]
    );
    insertEvent({
      accountId: existing.id,
      eventType: balanceChanged ? "balance_adjustment" : "details_updated",
      amount: balanceChanged ? money(updated.balance - Number(existing.balance)) : null,
      balanceBefore: Number(existing.balance),
      balanceAfter: updated.balance,
      reason: balanceChanged ? reason : "Customer credit account details updated",
      changes,
      tenant,
      userId: req.user.id,
      createdAt: now,
    });
  });

  accrueOverdueIncidents(tenant, req.user.id);
  await syncTenant(tenant);
  res.json(parseAccount(findAccount(existing.id, tenant)));
});

const issueCustomerCreditItems = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const body = req.body || {};
  const requestedItems = normalizeRequestedItems(body.items);
  if (!requestedItems.length) {
    res.status(400);
    throw new Error("Add at least one product to issue on credit");
  }
  const issueId = body.issueId || crypto.randomUUID();
  if (!/^[0-9a-f-]{36}$/i.test(issueId)) {
    res.status(400);
    throw new Error("Credit item issue ID must be a UUID");
  }
  const accountId = req.params.accountId;
  const existing = findAccount(accountId, tenant);
  if (!existing) {
    res.status(404);
    throw new Error("Customer credit account not found");
  }
  const replay = db.get(
    `SELECT * FROM customer_credit_events
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [issueId, tenant.adminId, tenant.storeId]
  );
  if (replay) {
    const savedItems = replay.changes ? JSON.parse(replay.changes).requestedItems : null;
    if (replay.accountId !== accountId || replay.eventType !== "items_issued" ||
        JSON.stringify(savedItems) !== JSON.stringify(requestedItems)) {
      res.status(409);
      throw new Error("Credit item issue ID was already used with different details");
    }
    return res.json({
      success: true,
      replayed: true,
      event: parseEvent(replay),
      account: parseAccount(findAccount(accountId, tenant)),
    });
  }

  const dueDate = existing.balance > 0
    ? existing.dueDate
    : validateDueDate(body.dueDate);
  const now = new Date().toISOString();
  const result = db.transaction(() => {
    const account = findAccount(accountId, tenant);
    if (!account) throw Object.assign(new Error("Customer credit account not found"), { statusCode: 404 });
    const items = snapshotCreditItems(requestedItems, tenant);
    const amount = money(items.reduce((sum, item) => sum + item.total, 0));
    if (amount <= 0) {
      throw Object.assign(new Error("Credit items must have a positive total"), { statusCode: 400 });
    }
    const balanceBefore = money(account.balance);
    const balanceAfter = money(balanceBefore + amount);
    const accountItems = JSON.parse(account.items || "[]");
    const allItems = [...accountItems, ...items];
    const changed = db.run(
      `UPDATE customer_credit_accounts
       SET balance = ?, dueDate = ?, items = ?, overdueEpisodeOpen = CASE
             WHEN ? = 0 THEN 0 ELSE overdueEpisodeOpen END,
           updatedAt = ?, syncStatus = 'pending', retryCount = 0
       WHERE id = ? AND adminId = ? AND storeId = ? AND balance = ?`,
      [balanceAfter, dueDate, JSON.stringify(allItems), balanceBefore,
        now, account.id, tenant.adminId, tenant.storeId, balanceBefore]
    );
    if (changed.changes !== 1) {
      throw Object.assign(new Error("Customer balance changed; reload and retry"), { statusCode: 409 });
    }
    deductCreditItems(items, { accountId, eventId: issueId, tenant, userId: req.user.id });
    const eventId = insertEvent({
      id: issueId,
      accountId,
      eventType: "items_issued",
      amount,
      balanceBefore,
      balanceAfter,
      reason: "Inventory items issued on customer credit",
      changes: { requestedItems, items, dueDate },
      tenant,
      userId: req.user.id,
      createdAt: now,
    });
    return {
      event: db.get("SELECT * FROM customer_credit_events WHERE id = ?", [eventId]),
    };
  });
  accrueOverdueIncidents(tenant, req.user.id);
  await syncTenant(tenant);
  res.status(201).json({
    success: true,
    replayed: false,
    event: parseEvent(result.event),
    account: parseAccount(findAccount(accountId, tenant)),
  });
});

const recordCustomerCreditPayment = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const body = req.body || {};
  const amount = money(body.amount);
  const paymentMethod = String(body.paymentMethod || "").toLowerCase();
  const reference = String(body.reference || "").trim();
  const paymentId = body.paymentId || crypto.randomUUID();
  if (!Number.isFinite(Number(body.amount)) || amount <= 0) {
    res.status(400);
    throw new Error("Payment amount must be greater than zero");
  }
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    res.status(400);
    throw new Error("Choose a valid payment method");
  }
  if (reference.length > 120) {
    res.status(400);
    throw new Error("Payment reference must be 120 characters or fewer");
  }
  if (!/^[0-9a-f-]{36}$/i.test(paymentId)) {
    res.status(400);
    throw new Error("Payment ID must be a UUID");
  }
  if (!findAccount(req.params.accountId, tenant)) {
    res.status(404);
    throw new Error("Customer credit account not found");
  }
  accrueOverdueIncidents(tenant, req.user.id);

  const replay = db.get(
    `SELECT * FROM customer_credit_events
     WHERE id = ? AND adminId = ? AND storeId = ?`,
    [paymentId, tenant.adminId, tenant.storeId]
  );
  if (replay) {
    const account = findAccount(req.params.accountId, tenant);
    if (!account || replay.accountId !== account.id || replay.eventType !== "payment") {
      res.status(409);
      throw new Error("Payment ID is already used by another record");
    }
    if (money(replay.amount) !== amount ||
        replay.paymentMethod !== paymentMethod ||
        (replay.reference || "") !== (reference || "")) {
      res.status(409);
      throw new Error("Payment ID was already used with different payment details");
    }
    return res.json({ success: true, replayed: true, payment: parseEvent(replay), account: parseAccount(account) });
  }

  const result = db.transaction(() => {
    const account = findAccount(req.params.accountId, tenant);
    if (!account) throw Object.assign(new Error("Customer credit account not found"), { statusCode: 404 });
    const previousBalance = money(account.balance);
    if (amount > previousBalance) {
      throw Object.assign(new Error(`Payment exceeds outstanding balance of ${previousBalance}`), { statusCode: 400 });
    }
    const remaining = money(previousBalance - amount);
    const now = new Date().toISOString();
    const changed = db.run(
      `UPDATE customer_credit_accounts
       SET balance = ?, overdueEpisodeOpen = CASE WHEN ? = 0 THEN 0 ELSE overdueEpisodeOpen END,
           updatedAt = ?, syncStatus = 'pending', retryCount = 0
       WHERE id = ? AND adminId = ? AND storeId = ? AND balance = ?`,
      [remaining, remaining, now, account.id, tenant.adminId, tenant.storeId, previousBalance]
    );
    if (changed.changes !== 1) {
      throw Object.assign(new Error("Customer balance changed; reload and retry"), { statusCode: 409 });
    }
    const id = insertEvent({
      id: paymentId,
      accountId: account.id,
      eventType: "payment",
      amount,
      balanceBefore: previousBalance,
      balanceAfter: remaining,
      paymentMethod,
      reference: reference || null,
      tenant,
      userId: req.user.id,
      createdAt: now,
    });
    return { payment: db.get("SELECT * FROM customer_credit_events WHERE id = ?", [id]), account: findAccount(account.id, tenant) };
  });
  await syncTenant(tenant);
  res.status(201).json({
    success: true,
    replayed: false,
    payment: parseEvent(result.payment),
    account: parseAccount(result.account),
  });
});

const listCustomerCreditEvents = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  await syncTenant(tenant);
  const events = db.all(
    `SELECT e.*, a.name AS customerName, a.idNumber
     FROM customer_credit_events e
     JOIN customer_credit_accounts a
       ON a.id = e.accountId AND a.adminId = e.adminId AND a.storeId = e.storeId
     WHERE e.adminId = ? AND e.storeId = ?
     ORDER BY e.createdAt DESC, e.rowid DESC
     LIMIT 200`,
    [tenant.adminId, tenant.storeId]
  );
  res.json(events.map(parseEvent));
});

module.exports = {
  listCustomerCredit,
  createCustomerCredit,
  updateCustomerCredit,
  issueCustomerCreditItems,
  recordCustomerCreditPayment,
  listCustomerCreditEvents,
};
