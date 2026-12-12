"use strict";

const defaultDatabase = require("../sqlite");

const MAX_RETRIES = 5;

const defaultTenantQuery = (...args) =>
  require("../services/storeDatabase").queryForStore(...args);

function toIso(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function getTenantKey(adminId, storeId) {
  return JSON.stringify([String(adminId), String(storeId)]);
}

function addTenant(groups, adminId, storeId) {
  if (!adminId || !storeId) return null;
  const key = getTenantKey(adminId, storeId);
  if (!groups.has(key)) {
    groups.set(key, {
      adminId: String(adminId),
      storeId: String(storeId),
      expenses: [],
      supplierPayments: [],
    });
  }
  return groups.get(key);
}

async function syncExpenses({
  database = defaultDatabase,
  tenantQuery = defaultTenantQuery,
  tenant,
} = {}) {
  const groups = new Map();
  const tenantFilter = tenant ? "AND adminId = ? AND storeId = ?" : "";
  const tenantParams = tenant ? [tenant.adminId, tenant.storeId] : [];
  const pendingExpenses = database.all(`
    SELECT * FROM local_expenses
    WHERE syncStatus = 'pending' AND COALESCE(retryCount, 0) < ?
      ${tenantFilter}
    ORDER BY updatedAt ASC
    LIMIT 500
  `, [MAX_RETRIES, ...tenantParams]);
  const pendingPayments = database.all(`
    SELECT * FROM supplier_payments
    WHERE syncStatus = 'pending' AND COALESCE(retryCount, 0) < ?
      ${tenantFilter}
    ORDER BY paidAt ASC
    LIMIT 500
  `, [MAX_RETRIES, ...tenantParams]);

  for (const expense of pendingExpenses) {
    addTenant(groups, expense.adminId, expense.storeId)?.expenses.push(expense);
  }
  for (const payment of pendingPayments) {
    addTenant(groups, payment.adminId, payment.storeId)?.supplierPayments.push(payment);
  }
  if (tenant) addTenant(groups, tenant.adminId, tenant.storeId);

  let successful = true;
  for (const group of groups.values()) {
    let groupFailure = null;
    for (const expense of group.expenses) {
      if (groupFailure) {
        const retries = Number(expense.retryCount || 0) + 1;
        database.run(
          `UPDATE local_expenses
           SET retryCount = ?, syncStatus = ?
           WHERE id = ? AND adminId = ? AND storeId = ?`,
          [retries, retries >= MAX_RETRIES ? "failed" : "pending",
            expense.id, group.adminId, group.storeId]
        );
        continue;
      }
      try {
        const result = await tenantQuery(
          group.adminId,
          group.storeId,
          `INSERT INTO smartstock_expenses (
             id, expense_type, name, amount, currency, due_date, paid_at,
             payment_method, supplier_name, is_recurring, recurrence_interval,
             next_due_date, parent_expense_id, period_key, notes,
             admin_id, store_id, created_by, created_at, updated_at
           ) VALUES (
             $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
             $16,$17,$18,$19,$20
           )
           ON CONFLICT (id) DO UPDATE SET
             expense_type = EXCLUDED.expense_type,
             name = EXCLUDED.name,
             amount = EXCLUDED.amount,
             currency = EXCLUDED.currency,
             due_date = EXCLUDED.due_date,
             paid_at = EXCLUDED.paid_at,
             payment_method = EXCLUDED.payment_method,
             supplier_name = EXCLUDED.supplier_name,
             is_recurring = EXCLUDED.is_recurring,
             recurrence_interval = EXCLUDED.recurrence_interval,
             next_due_date = EXCLUDED.next_due_date,
             parent_expense_id = EXCLUDED.parent_expense_id,
             period_key = EXCLUDED.period_key,
             notes = EXCLUDED.notes,
             updated_at = EXCLUDED.updated_at
           WHERE smartstock_expenses.admin_id = EXCLUDED.admin_id
             AND smartstock_expenses.store_id = EXCLUDED.store_id
           RETURNING id`,
          [
            expense.id, expense.expenseType, expense.name, expense.amount,
            expense.currency, expense.dueDate, expense.paidAt,
            expense.paymentMethod, expense.supplierName,
            Boolean(expense.isRecurring), expense.recurrenceInterval,
            expense.nextDueDate, expense.parentExpenseId, expense.periodKey,
            expense.notes, group.adminId, group.storeId, expense.createdBy,
            toIso(expense.createdAt), toIso(expense.updatedAt),
          ]
        );
        if (!result.rows.length) {
          throw new Error("Expense ID is already owned by another store");
        }
        database.run(
          `UPDATE local_expenses
           SET syncStatus = 'synced', retryCount = 0, syncedAt = CURRENT_TIMESTAMP
           WHERE id = ? AND adminId = ? AND storeId = ?`,
          [expense.id, group.adminId, group.storeId]
        );
      } catch (error) {
        successful = false;
        groupFailure = error;
        const retries = Number(expense.retryCount || 0) + 1;
        database.run(
          `UPDATE local_expenses
           SET retryCount = ?, syncStatus = ?
           WHERE id = ? AND adminId = ? AND storeId = ?`,
          [retries, retries >= MAX_RETRIES ? "failed" : "pending",
            expense.id, group.adminId, group.storeId]
        );
        console.error(`Expense sync failed for ${expense.id}:`, error.message);
      }
    }

    for (const payment of group.supplierPayments) {
      if (groupFailure) {
        const retries = Number(payment.retryCount || 0) + 1;
        database.run(
          `UPDATE supplier_payments
           SET retryCount = ?, syncStatus = ?
           WHERE id = ? AND adminId = ? AND storeId = ?`,
          [retries, retries >= MAX_RETRIES ? "failed" : "pending",
            payment.id, group.adminId, group.storeId]
        );
        continue;
      }
      try {
        const result = await tenantQuery(
          group.adminId,
          group.storeId,
          `INSERT INTO smartstock_supplier_payments (
             id, supplier_name, amount, currency, payment_method, reference,
             notes, paid_at, admin_id, store_id, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id
           WHERE smartstock_supplier_payments.admin_id = EXCLUDED.admin_id
             AND smartstock_supplier_payments.store_id = EXCLUDED.store_id
           RETURNING id`,
          [
            payment.id, payment.supplierName, payment.amount, payment.currency,
            payment.paymentMethod, payment.reference, payment.notes,
            toIso(payment.paidAt), group.adminId, group.storeId, payment.createdBy,
          ]
        );
        if (!result.rows.length) {
          throw new Error("Payment ID is already owned by another store");
        }
        database.run(
          `UPDATE supplier_payments
           SET syncStatus = 'synced', retryCount = 0, syncedAt = CURRENT_TIMESTAMP
           WHERE id = ? AND adminId = ? AND storeId = ?`,
          [payment.id, group.adminId, group.storeId]
        );
      } catch (error) {
        successful = false;
        groupFailure = error;
        const retries = Number(payment.retryCount || 0) + 1;
        database.run(
          `UPDATE supplier_payments
           SET retryCount = ?, syncStatus = ?
           WHERE id = ? AND adminId = ? AND storeId = ?`,
          [retries, retries >= MAX_RETRIES ? "failed" : "pending",
            payment.id, group.adminId, group.storeId]
        );
        console.error(`Supplier payment sync failed for ${payment.id}:`, error.message);
      }
    }

    if (groupFailure) continue;

    try {
      const { rows: expenses } = await tenantQuery(
        group.adminId,
        group.storeId,
        `SELECT * FROM smartstock_expenses
         WHERE admin_id = $1 AND store_id = $2
         ORDER BY due_date DESC, created_at DESC`,
        [group.adminId, group.storeId]
      );
      for (const expense of expenses) {
        database.run(
          `INSERT INTO local_expenses (
             id, expenseType, name, amount, currency, dueDate, paidAt,
             paymentMethod, supplierName, isRecurring, recurrenceInterval,
             nextDueDate, parentExpenseId, periodKey, notes, storeId, adminId,
             createdBy, syncStatus, retryCount, syncedAt, createdAt, updatedAt
           ) VALUES (
             ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
             'synced', 0, CURRENT_TIMESTAMP, ?, ?
           )
           ON CONFLICT (id) DO UPDATE SET
             expenseType = excluded.expenseType,
             name = excluded.name,
             amount = excluded.amount,
             currency = excluded.currency,
             dueDate = excluded.dueDate,
             paidAt = excluded.paidAt,
             paymentMethod = excluded.paymentMethod,
             supplierName = excluded.supplierName,
             isRecurring = excluded.isRecurring,
             recurrenceInterval = excluded.recurrenceInterval,
             nextDueDate = excluded.nextDueDate,
             parentExpenseId = excluded.parentExpenseId,
             periodKey = excluded.periodKey,
             notes = excluded.notes,
             syncedAt = CURRENT_TIMESTAMP,
             updatedAt = excluded.updatedAt
           WHERE local_expenses.adminId = excluded.adminId
             AND local_expenses.storeId = excluded.storeId
             AND local_expenses.syncStatus = 'synced'
             AND excluded.updatedAt > local_expenses.updatedAt`,
          [
            expense.id, expense.expense_type, expense.name, expense.amount,
            expense.currency, expense.due_date, expense.paid_at,
            expense.payment_method, expense.supplier_name,
            expense.is_recurring ? 1 : 0, expense.recurrence_interval,
            expense.next_due_date, expense.parent_expense_id, expense.period_key,
            expense.notes, group.storeId, group.adminId, expense.created_by,
            toIso(expense.created_at), toIso(expense.updated_at),
          ]
        );
      }

      const { rows: payments } = await tenantQuery(
        group.adminId,
        group.storeId,
        `SELECT * FROM smartstock_supplier_payments
         WHERE admin_id = $1 AND store_id = $2
         ORDER BY paid_at DESC`,
        [group.adminId, group.storeId]
      );
      for (const payment of payments) {
        database.run(
          `INSERT OR IGNORE INTO supplier_payments (
             id, supplierName, amount, currency, paymentMethod, reference,
             notes, paidAt, storeId, adminId, createdBy, syncStatus,
             retryCount, syncedAt
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', 0, CURRENT_TIMESTAMP)`,
          [
            payment.id, payment.supplier_name, payment.amount, payment.currency,
            payment.payment_method, payment.reference, payment.notes,
            toIso(payment.paid_at), group.storeId, group.adminId, payment.created_by,
          ]
        );
      }
    } catch (error) {
      successful = false;
      console.warn(`Expense download sync deferred for store ${group.storeId}:`, error.message);
    }
  }

  return successful;
}

module.exports = syncExpenses;
