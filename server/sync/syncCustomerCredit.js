const defaultTenantQuery = (...args) => require("../services/storeDatabase").queryForStore(...args);
const MAX_RETRIES = 5;

function toIso(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

async function syncCustomerCredit({
  database,
  tenant,
  tenantQueryFn = defaultTenantQuery,
} = {}) {
  if (!tenant?.adminId || !tenant?.storeId) {
    throw new TypeError("Customer credit sync requires an administrator and store");
  }
  const localDb = database || require("../sqlite");

  const accounts = localDb.all(
    `SELECT * FROM customer_credit_accounts
     WHERE adminId = ? AND storeId = ? AND syncStatus = 'pending'
       AND COALESCE(retryCount, 0) < ?
     ORDER BY updatedAt ASC`,
    [tenant.adminId, tenant.storeId, MAX_RETRIES]
  );
  for (const account of accounts) {
    try {
      const result = await tenantQueryFn(tenant.adminId, tenant.storeId, `
        INSERT INTO smartstock_customer_credit_accounts (
          id, name, phone, id_number, balance, items, due_date, late_incident_count,
          overdue_episode_open, permanent_red, created_by, created_at,
          updated_at, admin_id, store_id
        ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          phone = EXCLUDED.phone,
          id_number = EXCLUDED.id_number,
          balance = EXCLUDED.balance,
          items = EXCLUDED.items,
          due_date = EXCLUDED.due_date,
          late_incident_count = EXCLUDED.late_incident_count,
          overdue_episode_open = EXCLUDED.overdue_episode_open,
          permanent_red = EXCLUDED.permanent_red,
          updated_at = EXCLUDED.updated_at,
          synced_at = NOW()
        WHERE smartstock_customer_credit_accounts.admin_id = EXCLUDED.admin_id
          AND smartstock_customer_credit_accounts.store_id = EXCLUDED.store_id
          AND smartstock_customer_credit_accounts.updated_at <= EXCLUDED.updated_at
        RETURNING id
      `, [
        account.id, account.name, account.phone, account.idNumber, account.balance,
        account.items || "[]", account.dueDate, account.lateIncidentCount,
        Boolean(account.overdueEpisodeOpen), Boolean(account.permanentRed),
        account.createdBy || null, toIso(account.createdAt), toIso(account.updatedAt),
        account.adminId, account.storeId,
      ]);
      if (!result.rows.length) {
        throw new Error("Credit account sync conflicted with a newer or differently scoped record");
      }
      localDb.run(
        `UPDATE customer_credit_accounts
         SET syncStatus = 'synced', retryCount = 0, syncedAt = CURRENT_TIMESTAMP
         WHERE id = ? AND adminId = ? AND storeId = ?`,
        [account.id, tenant.adminId, tenant.storeId]
      );
    } catch (error) {
      const retries = Number(account.retryCount || 0) + 1;
      localDb.run(
        `UPDATE customer_credit_accounts SET retryCount = ?, syncStatus = ?
         WHERE id = ? AND adminId = ? AND storeId = ?`,
        [retries, retries >= MAX_RETRIES ? "failed" : "pending",
          account.id, tenant.adminId, tenant.storeId]
      );
      console.error(`Customer credit account sync failed for ${account.id}:`, error.message);
    }
  }

  const events = localDb.all(
    `SELECT * FROM customer_credit_events
     WHERE adminId = ? AND storeId = ? AND syncStatus = 'pending'
       AND COALESCE(retryCount, 0) < ?
     ORDER BY createdAt ASC
     LIMIT 500`,
    [tenant.adminId, tenant.storeId, MAX_RETRIES]
  );
  for (const event of events) {
    try {
      await tenantQueryFn(tenant.adminId, tenant.storeId, `
        INSERT INTO smartstock_customer_credit_events (
          id, account_id, event_type, amount, balance_before, balance_after,
          payment_method, reference, reason, changes, created_by, created_at,
          admin_id, store_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14)
        ON CONFLICT (id) DO NOTHING
      `, [
        event.id, event.accountId, event.eventType, event.amount,
        event.balanceBefore, event.balanceAfter, event.paymentMethod,
        event.reference, event.reason, event.changes, event.createdBy || null,
        toIso(event.createdAt), event.adminId, event.storeId,
      ]);
      const confirmation = await tenantQueryFn(tenant.adminId, tenant.storeId, `
        SELECT id FROM smartstock_customer_credit_events
        WHERE id = $1 AND admin_id = $2 AND store_id = $3
      `, [event.id, tenant.adminId, tenant.storeId]);
      if (!confirmation.rows.length) {
        throw new Error("Credit event was not confirmed in its store database");
      }
      localDb.run(
        `UPDATE customer_credit_events
         SET syncStatus = 'synced', retryCount = 0, syncedAt = CURRENT_TIMESTAMP
         WHERE id = ? AND adminId = ? AND storeId = ?`,
        [event.id, tenant.adminId, tenant.storeId]
      );
    } catch (error) {
      const retries = Number(event.retryCount || 0) + 1;
      localDb.run(
        `UPDATE customer_credit_events SET retryCount = ?, syncStatus = ?
         WHERE id = ? AND adminId = ? AND storeId = ?`,
        [retries, retries >= MAX_RETRIES ? "failed" : "pending",
          event.id, tenant.adminId, tenant.storeId]
      );
      console.error(`Customer credit event sync failed for ${event.id}:`, error.message);
    }
  }

  const remoteAccounts = await tenantQueryFn(tenant.adminId, tenant.storeId, `
    SELECT id, name, phone, id_number, balance, items, due_date, late_incident_count,
           overdue_episode_open, permanent_red, created_by, created_at,
           updated_at, admin_id, store_id
    FROM smartstock_customer_credit_accounts
    WHERE admin_id = $1 AND store_id = $2
    ORDER BY name
  `, [tenant.adminId, tenant.storeId]);
  for (const account of remoteAccounts.rows) {
    localDb.run(
      `INSERT INTO customer_credit_accounts (
         id, name, phone, idNumber, balance, items, dueDate, lateIncidentCount,
         overdueEpisodeOpen, permanentRed, createdBy, createdAt, updatedAt,
         adminId, storeId, syncStatus, retryCount, syncedAt
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', 0, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         phone = excluded.phone,
         idNumber = excluded.idNumber,
         balance = excluded.balance,
         items = excluded.items,
         dueDate = excluded.dueDate,
         lateIncidentCount = excluded.lateIncidentCount,
         overdueEpisodeOpen = excluded.overdueEpisodeOpen,
         permanentRed = excluded.permanentRed,
         createdBy = excluded.createdBy,
         updatedAt = excluded.updatedAt,
         syncStatus = 'synced',
         retryCount = 0,
         syncedAt = CURRENT_TIMESTAMP
       WHERE customer_credit_accounts.adminId = excluded.adminId
         AND customer_credit_accounts.storeId = excluded.storeId
         AND customer_credit_accounts.syncStatus = 'synced'
         AND excluded.updatedAt > customer_credit_accounts.updatedAt`,
      [
        account.id, account.name, account.phone, account.id_number,
        Number(account.balance), JSON.stringify(account.items || []),
        String(account.due_date).slice(0, 10), Number(account.late_incident_count),
        account.overdue_episode_open ? 1 : 0, account.permanent_red ? 1 : 0, account.created_by || null,
        toIso(account.created_at), toIso(account.updated_at),
        account.admin_id, account.store_id,
      ]
    );
  }

  const remoteEvents = await tenantQueryFn(tenant.adminId, tenant.storeId, `
    SELECT id, account_id, event_type, amount, balance_before, balance_after,
           payment_method, reference, reason, changes, created_by, created_at,
           admin_id, store_id
    FROM smartstock_customer_credit_events
    WHERE admin_id = $1 AND store_id = $2
    ORDER BY created_at DESC
    LIMIT 1000
  `, [tenant.adminId, tenant.storeId]);
  for (const event of remoteEvents.rows) {
    localDb.run(
      `INSERT OR IGNORE INTO customer_credit_events (
         id, accountId, eventType, amount, balanceBefore, balanceAfter,
         paymentMethod, reference, reason, changes, createdBy, createdAt,
         adminId, storeId, syncStatus, retryCount, syncedAt
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', 0, CURRENT_TIMESTAMP)`,
      [
        event.id, event.account_id, event.event_type, event.amount,
        event.balance_before, event.balance_after, event.payment_method,
        event.reference, event.reason,
        event.changes === null ? null : JSON.stringify(event.changes),
        event.created_by, toIso(event.created_at), event.admin_id, event.store_id,
      ]
    );
  }

  return true;
}

module.exports = syncCustomerCredit;
