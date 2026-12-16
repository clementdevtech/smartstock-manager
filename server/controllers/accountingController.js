"use strict";

const asyncHandler = require("express-async-handler");
const { randomUUID } = require("node:crypto");
const {
  queryForStore,
  withStoreTransaction,
} = require("../services/storeDatabase");

const OPENING_ACCOUNT_TYPES = Object.freeze({
  cash_on_hand: "Cash on hand",
  bank_account: "Bank account",
  mpesa_account: "M-Pesa account",
  other_mobile_money: "Other mobile-money account",
  customer_receivables: "Customer outstanding debts",
  inventory: "Inventory",
  furniture_equipment: "Furniture and equipment",
  vehicles: "Vehicles",
  buildings_property: "Buildings and property",
  other_assets: "Other assets",
  supplier_payables: "Supplier outstanding balances",
  customer_deposits: "Customer deposits",
  loans: "Outstanding loans",
  taxes_payable: "Taxes payable",
  employee_liabilities: "Employee liabilities",
  other_liabilities: "Other liabilities",
  owner_capital: "Owner capital",
  owner_contributions: "Owner contributions",
  owner_drawings: "Owner drawings",
  retained_earnings: "Retained earnings",
  other_equity: "Other equity",
});

const NAMED_ACCOUNT_TYPES = new Set([
  "cash_on_hand",
  "bank_account",
  "mpesa_account",
  "other_mobile_money",
  "other_assets",
  "other_liabilities",
  "other_equity",
]);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONEY_PATTERN = /^\d{1,15}(?:\.\d{1,2})?$/;

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function validDate(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function requireOwner(req, res) {
  if (String(req.user?.role || "").toLowerCase() !== "admin") {
    res.status(403).json({ message: "Only the store owner can manage accounting setup" });
    return null;
  }
  const adminId = req.user.adminId || req.user.id;
  const storeId = req.user.storeId;
  if (!adminId || !storeId) {
    res.status(400).json({ message: "A store is required to manage accounting setup" });
    return null;
  }
  return {
    adminId: String(adminId),
    storeId: String(storeId),
    userId: String(req.user.id || req.user.adminId),
  };
}

function normalizeSetup(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw httpError("Provide accounting configuration values");
  }
  const {
    financialYearStart,
    financialYearEnd,
    reportingCurrency,
    accountingMethod,
    hasMultipleCashAccounts,
    usesBankAccounts,
    usesMobileMoneyAccounts,
  } = body;

  if (!validDate(financialYearStart) || !validDate(financialYearEnd)) {
    throw httpError("Enter valid financial year start and end dates");
  }
  if (financialYearStart > financialYearEnd) {
    throw httpError("Financial year end date must be on or after the start date");
  }
  if (typeof reportingCurrency !== "string" || !/^[A-Za-z]{3}$/.test(reportingCurrency)) {
    throw httpError("Enter a three-letter reporting currency code");
  }
  if (!["cash", "accrual"].includes(accountingMethod)) {
    throw httpError("Choose cash or accrual accounting");
  }
  for (const [label, value] of [
    ["multiple cash accounts", hasMultipleCashAccounts],
    ["bank account usage", usesBankAccounts],
    ["mobile-money account usage", usesMobileMoneyAccounts],
  ]) {
    if (typeof value !== "boolean") {
      throw httpError(`Answer whether the business uses ${label}`);
    }
  }

  return {
    financialYearStart,
    financialYearEnd,
    reportingCurrency: reportingCurrency.toUpperCase(),
    accountingMethod,
    hasMultipleCashAccounts,
    usesBankAccounts,
    usesMobileMoneyAccounts,
  };
}

function normalizeOpeningLine(line) {
  if (!line || typeof line !== "object" || Array.isArray(line)) {
    throw httpError("Each opening balance entry must be an object");
  }
  const accountKey = String(line.accountKey || "");
  const label = OPENING_ACCOUNT_TYPES[accountKey];
  if (!label) throw httpError("Choose a supported opening balance account");

  const responseStatus = line.responseStatus;
  if (!["provided", "not_applicable"].includes(responseStatus)) {
    throw httpError(`Choose whether ${label} has an opening balance or is not applicable`);
  }
  const accountName = String(line.accountName || "").trim();
  if (responseStatus === "provided" && NAMED_ACCOUNT_TYPES.has(accountKey) && !accountName) {
    throw httpError(`Enter an account name for ${label}`);
  }
  if (accountName.length > 200) throw httpError("Account name must be 200 characters or fewer");

  let debitAmount = null;
  let creditAmount = null;
  if (responseStatus === "provided") {
    const amount = String(line.amount ?? "").trim();
    if (!MONEY_PATTERN.test(amount)) {
      throw httpError(`Enter a valid non-negative amount for ${label}; use 0 for an explicit zero`);
    }
    if (!["debit", "credit"].includes(line.balanceSide)) {
      throw httpError(`Choose debit or credit for ${label}`);
    }
    const [whole, fraction = ""] = amount.split(".");
    const normalizedAmount = `${whole}.${fraction.padEnd(2, "0")}`;
    debitAmount = line.balanceSide === "debit" ? normalizedAmount : "0.00";
    creditAmount = line.balanceSide === "credit" ? normalizedAmount : "0.00";
  }

  const description = String(line.description || "").trim();
  const supportingReference = String(line.supportingReference || "").trim();
  if (description.length > 500 || supportingReference.length > 500) {
    throw httpError("Descriptions and supporting-document references must be 500 characters or fewer");
  }

  return {
    id: line.id ? String(line.id) : null,
    accountKey,
    accountName: accountName || label,
    responseStatus,
    debitAmount,
    creditAmount,
    description,
    supportingReference,
  };
}

function decimalToCents(value) {
  const text = String(value ?? "0").trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw httpError("Opening balance contains an invalid amount", 409);
  return BigInt(match[1]) * 100n + BigInt((match[2] || "").padEnd(2, "0"));
}

function centsToAmount(cents) {
  const whole = cents / 100n;
  const fraction = String(cents % 100n).padStart(2, "0");
  return `${whole}.${fraction}`;
}

async function lockAccountingSetup(client, tenant) {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
    [tenant.adminId, tenant.storeId],
  );
}

function validateOpeningBalance(lines, setup) {
  const errors = [];
  const groups = new Map();
  for (const key of Object.keys(OPENING_ACCOUNT_TYPES)) groups.set(key, []);
  for (const line of lines) {
    groups.get(line.account_key)?.push(line);
  }

  for (const [key, entries] of groups) {
    if (!entries.length) {
      errors.push(`Enter an amount or mark ${OPENING_ACCOUNT_TYPES[key]} as not applicable`);
      continue;
    }
    const notApplicable = entries.filter((entry) => entry.response_status === "not_applicable");
    const provided = entries.filter((entry) => entry.response_status === "provided");
    if (notApplicable.length > 0 && (notApplicable.length > 1 || provided.length > 0)) {
      errors.push(`${OPENING_ACCOUNT_TYPES[key]} cannot be both not applicable and provided`);
    }
    const names = provided.map((entry) => String(entry.account_name || "").trim().toLowerCase());
    if (new Set(names).size !== names.length) {
      errors.push(`Account names for ${OPENING_ACCOUNT_TYPES[key]} must be unique`);
    }
  }

  if (setup.uses_bank_accounts === true &&
      groups.get("bank_account").some((line) => line.response_status === "not_applicable")) {
    errors.push("A bank balance is required because bank accounts are enabled");
  }
  if (setup.uses_bank_accounts === false &&
      groups.get("bank_account").some((line) => line.response_status === "provided")) {
    errors.push("Bank account balances conflict with the configuration saying no bank accounts are used");
  }
  if (setup.uses_mobile_money_accounts === true &&
      ["mpesa_account", "other_mobile_money"].every((key) =>
        groups.get(key).every((line) => line.response_status === "not_applicable"))) {
    errors.push("Provide at least one mobile-money balance when mobile-money accounts are enabled");
  }
  if (setup.uses_mobile_money_accounts === false &&
      ["mpesa_account", "other_mobile_money"].some((key) =>
        groups.get(key).some((line) => line.response_status === "provided"))) {
    errors.push("Mobile-money balances conflict with the configuration saying none are used");
  }
  const cashAccounts = groups.get("cash_on_hand").filter((line) => line.response_status === "provided");
  if (setup.has_multiple_cash_accounts === true && cashAccounts.length < 2) {
    errors.push("Enter each cash account when multiple cash accounts are used");
  }
  if (setup.has_multiple_cash_accounts === false && cashAccounts.length > 1) {
    errors.push("Multiple cash balances conflict with the configuration saying only one cash account is used");
  }

  const debitCents = lines.reduce(
    (total, line) => total + decimalToCents(line.debit_amount || "0"),
    0n,
  );
  const creditCents = lines.reduce(
    (total, line) => total + decimalToCents(line.credit_amount || "0"),
    0n,
  );

  return {
    errors,
    debitTotal: centsToAmount(debitCents),
    creditTotal: centsToAmount(creditCents),
    difference: centsToAmount(debitCents > creditCents
      ? debitCents - creditCents
      : creditCents - debitCents),
    balanced: debitCents === creditCents,
  };
}

function mapSetup(row) {
  if (!row) return null;
  return {
    financialYearStart: row.financial_year_start,
    financialYearEnd: row.financial_year_end,
    reportingCurrency: row.reporting_currency?.trim() || "",
    accountingMethod: row.accounting_method || "",
    hasMultipleCashAccounts: row.has_multiple_cash_accounts,
    usesBankAccounts: row.uses_bank_accounts,
    usesMobileMoneyAccounts: row.uses_mobile_money_accounts,
    updatedAt: row.updated_at,
  };
}

function mapOpeningLine(row) {
  const debit = row.debit_amount == null ? null : String(row.debit_amount);
  const credit = row.credit_amount == null ? null : String(row.credit_amount);
  const debitCents = decimalToCents(debit || "0");
  const creditCents = decimalToCents(credit || "0");
  return {
    id: row.id,
    accountKey: row.account_key,
    accountName: row.account_name,
    responseStatus: row.response_status,
    amount: row.response_status === "provided"
      ? centsToAmount(debitCents > creditCents ? debitCents : creditCents)
      : "",
    balanceSide: debitCents > 0n ? "debit" : "credit",
    description: row.description || "",
    supportingReference: row.supporting_reference || "",
    enteredBy: row.entered_by,
    modifiedBy: row.modified_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadOpeningBatch(adminId, storeId, batchId = null) {
  const result = await queryForStore(
    adminId,
    storeId,
    `SELECT id::text, effective_date, status, entered_by, submitted_by,
            submitted_at, approved_by, approved_at, created_at, updated_at
     FROM smartstock_accounting_opening_balance_batches
     WHERE admin_id = $1 AND store_id = $2
       AND ($3::uuid IS NULL OR id = $3::uuid)
     ORDER BY created_at DESC
     LIMIT 1`,
    [adminId, storeId, batchId],
  );
  const batch = result.rows[0];
  if (!batch) return null;
  const lineResult = await queryForStore(
    adminId,
    storeId,
    `SELECT id::text, account_key, account_name, response_status,
            debit_amount, credit_amount, description, supporting_reference,
            entered_by, modified_by, created_at, updated_at
     FROM smartstock_accounting_opening_balance_lines
     WHERE admin_id = $1 AND store_id = $2 AND batch_id = $3
     ORDER BY account_key, created_at, id`,
    [adminId, storeId, batch.id],
  );
  return {
    id: batch.id,
    effectiveDate: batch.effective_date,
    status: batch.status,
    enteredBy: batch.entered_by,
    submittedBy: batch.submitted_by,
    submittedAt: batch.submitted_at,
    approvedBy: batch.approved_by,
    approvedAt: batch.approved_at,
    createdAt: batch.created_at,
    updatedAt: batch.updated_at,
    entries: lineResult.rows.map(mapOpeningLine),
  };
}

function buildReadiness({
  setup,
  batch,
  businessName,
  businessType,
  inventory,
  expenses,
  receivables,
  latestStockCount,
}) {
  const configurationReady = Boolean(
    setup?.financialYearStart &&
    setup?.financialYearEnd &&
    setup?.reportingCurrency &&
    setup?.accountingMethod &&
    typeof setup.hasMultipleCashAccounts === "boolean" &&
    typeof setup.usesBankAccounts === "boolean" &&
    typeof setup.usesMobileMoneyAccounts === "boolean",
  );
  const openingStatus = !batch
    ? "needs_information"
    : batch.status === "pending_approval"
      ? "pending_approval"
      : batch.status === "approved"
        ? "ready"
        : "needs_information";
  const knownOpenReceivables = Number(receivables.open_sales || 0);
  const missingCosts = Number(inventory.missing_costs || 0);
  const inventoryCount = Number(inventory.total_items || 0);
  const expenseCount = Number(expenses.total_expenses || 0);
  const unclassifiedExpenses = Number(expenses.unclassified_expenses || 0);
  const profileReady = Boolean(businessName && businessType);

  const items = [
    {
      id: "business_profile",
      label: "Business name and type",
      status: profileReady ? "ready" : "needs_information",
      detail: profileReady
        ? "Using the existing store business profile."
        : "Complete the missing business name or type in the existing store profile.",
      action: { label: "Review business profile", path: "/settings" },
    },
    {
      id: "configuration",
      label: "Business accounting configuration",
      status: configurationReady ? "ready" : "needs_information",
      detail: configurationReady
        ? "Financial year, currency, accounting method, and account usage are recorded."
        : "Complete the financial year, reporting currency, accounting method, and account usage questions.",
      action: { label: "Complete setup", path: "/accounting-setup" },
    },
    {
      id: "opening_balances",
      label: "Opening balances",
      status: openingStatus,
      detail: !batch
        ? "No opening balance draft has been entered. A blank value is not treated as zero."
        : batch.status === "pending_approval"
          ? "Opening balances are awaiting owner review and approval."
          : batch.status === "approved"
            ? "Opening balance entries were approved; ledger posting is a later phase."
            : "Opening balance entries are incomplete or have not been submitted.",
      action: { label: "Enter opening balances", path: "/accounting-setup" },
    },
    {
      id: "inventory_costs",
      label: "Inventory costs",
      status: inventoryCount > 0 && missingCosts === 0
        ? "needs_reconciliation"
        : "needs_information",
      detail: inventoryCount === 0
        ? "No active inventory items were found in this store."
        : missingCosts
          ? `${missingCosts} of ${inventoryCount} active items have no positive recorded cost.`
          : `All ${inventoryCount} active items have positive recorded costs, but those costs are not yet reconciled.`,
      action: { label: "Review inventory", path: "/inventory" },
    },
    {
      id: "customer_receivables",
      label: "Customer receivables",
      status: knownOpenReceivables > 0 ? "needs_reconciliation" : "needs_information",
      detail: `${knownOpenReceivables} unpaid POS sales are present; other customer debts must be confirmed by the owner.`,
      action: { label: "Review customers", path: "/customers" },
    },
    {
      id: "supplier_payables",
      label: "Supplier balances",
      status: "needs_information",
      detail: "Supplier payments exist, but no supplier invoice/payables ledger was found.",
      action: { label: "Review supplier payments", path: "/operations" },
    },
    {
      id: "expense_classifications",
      label: "Expense classifications",
      status: expenseCount > 0 ? "needs_reconciliation" : "needs_information",
      detail: expenseCount
        ? `${unclassifiedExpenses} of ${expenseCount} recorded expenses have no category; existing free-form categories still need mapping.`
        : "No recorded expenses were found; confirm the business has none before financial reporting.",
      action: { label: "Review expenses", path: "/operations" },
    },
    {
      id: "sales_returns",
      label: "Sales returns and refunds",
      status: "unavailable",
      detail: "No linked sales return/refund transaction workflow is implemented.",
      action: { label: "Review sales", path: "/sales" },
    },
    {
      id: "chart_of_accounts",
      label: "Chart of accounts and ledger",
      status: "unavailable",
      detail: "The tenant chart of accounts and double-entry ledger are not implemented yet.",
      action: { label: "Complete setup", path: "/accounting-setup" },
    },
    {
      id: "cash_reconciliation",
      label: "Cash, bank, and mobile-money reconciliation",
      status: "unavailable",
      detail: "Financial-account balances and statement reconciliation are not implemented yet.",
      action: { label: "Complete setup", path: "/accounting-setup" },
    },
    {
      id: "stock_count",
      label: "Stock-count sessions",
      status: latestStockCount?.status === "approved" && latestStockCount.inventory_matches
        ? "ready"
        : latestStockCount?.status === "pending_approval"
          ? "pending_approval"
          : latestStockCount?.status === "approved"
            ? "needs_reconciliation"
            : "needs_information",
      detail: latestStockCount
        ? latestStockCount.status === "approved" && latestStockCount.inventory_matches
          ? `Latest session: ${latestStockCount.count_date} (${latestStockCount.item_count} items); current inventory still matches the approved count.`
          : latestStockCount.status === "approved"
            ? `Inventory has changed since the approved count on ${latestStockCount.count_date}; start a fresh session.`
            : `Latest session: ${latestStockCount.count_date} (${latestStockCount.status}, ${latestStockCount.item_count} items).`
        : "No stock-count session has captured the current inventory yet.",
      action: { label: "Manage stock counts", path: "/stock-counts" },
    },
  ];

  const reportReadiness = [
    {
      id: "balance_sheet",
      label: "Balance Sheet",
      status: "unavailable",
      missing: [
        "A chart of accounts and posted general ledger",
        "Approved opening balances and account reconciliations",
        "Complete asset, liability, and equity records",
      ],
      action: { label: "Complete accounting setup", path: "/accounting-setup" },
    },
    {
      id: "cash_flow",
      label: "Cash Flow Statement",
      status: "unavailable",
      missing: [
        "Registered cash-equivalent accounts with opening and closing balances",
        "Classified, reconciled cash movements and transfers",
      ],
      action: { label: "Complete accounting setup", path: "/accounting-setup" },
    },
    {
      id: "profit_loss",
      label: "Profit and Loss",
      status: "unavailable",
      missing: [
        "A posted ledger with complete income and expense classifications",
        "Linked sales returns/refunds and reviewed incomplete cost records",
      ],
      action: { label: "Review financial setup", path: "/accounting-setup" },
    },
    {
      id: "stock_variance",
      label: "Stock-Taking Variance",
      status: "unavailable",
      missing: [
        "An approved stock-count session for the reporting period",
        "A tenant-scoped stock-variance report implementation",
      ],
      action: { label: "Manage stock counts", path: "/stock-counts" },
    },
  ];

  return {
    businessType: businessType || null,
    items,
    reports: reportReadiness,
    knownData: {
      activeInventoryItems: inventoryCount,
      itemsWithoutRecordedCost: missingCosts,
      recordedExpenses: expenseCount,
      unclassifiedExpenses,
      unpaidPosSales: knownOpenReceivables,
    },
  };
}

async function getOpeningValidation(client, tenant, batchId) {
  await lockAccountingSetup(client, tenant);
  const batchResult = await client.query(
    `SELECT id::text, status, effective_date
     FROM smartstock_accounting_opening_balance_batches
     WHERE id = $1 AND admin_id = $2 AND store_id = $3
     FOR UPDATE`,
    [batchId, tenant.adminId, tenant.storeId],
  );
  const batch = batchResult.rows[0];
  if (!batch) return { error: "Opening balance batch not found", statusCode: 404 };

  const setupResult = await client.query(
    `SELECT financial_year_start, financial_year_end, reporting_currency,
            accounting_method, has_multiple_cash_accounts, uses_bank_accounts,
            uses_mobile_money_accounts
     FROM smartstock_accounting_setup
     WHERE admin_id = $1 AND store_id = $2`,
    [tenant.adminId, tenant.storeId],
  );
  const setup = setupResult.rows[0];
  if (!setup || !setup.financial_year_start || !setup.financial_year_end ||
      !setup.reporting_currency || !setup.accounting_method ||
      typeof setup.has_multiple_cash_accounts !== "boolean" ||
      typeof setup.uses_bank_accounts !== "boolean" ||
      typeof setup.uses_mobile_money_accounts !== "boolean") {
    return {
      error: "Complete the accounting configuration before submitting opening balances",
      statusCode: 409,
    };
  }
  if (batch.effective_date > setup.financial_year_start) {
    return {
      error: "The opening balance date must be on or before the financial year start date",
      statusCode: 400,
    };
  }

  const lineResult = await client.query(
    `SELECT account_key, account_name, response_status, debit_amount, credit_amount
     FROM smartstock_accounting_opening_balance_lines
     WHERE batch_id = $1 AND admin_id = $2 AND store_id = $3
     ORDER BY account_key, account_name`,
    [batchId, tenant.adminId, tenant.storeId],
  );
  const totals = validateOpeningBalance(lineResult.rows, setup);
  if (totals.errors.length) {
    return {
      error: "Opening balances are incomplete or conflict with the business configuration",
      issues: totals.errors,
      statusCode: 400,
    };
  }
  if (!totals.balanced) {
    return {
      error: `Opening balances do not balance: debits ${totals.debitTotal}, credits ${totals.creditTotal}, difference ${totals.difference}. Add or correct owner-supplied balances; SmartStock will not invent equity to force a balance.`,
      totals,
      statusCode: 409,
    };
  }
  return { batch, totals };
}

const getSetup = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;

  const [setupResult, profileResult, inventoryResult, expenseResult, receivableResult, batch, stockCountResult] =
    await Promise.all([
      queryForStore(
        tenant.adminId,
        tenant.storeId,
        `SELECT financial_year_start, financial_year_end, reporting_currency,
                accounting_method, has_multiple_cash_accounts,
                uses_bank_accounts, uses_mobile_money_accounts, updated_at
         FROM smartstock_accounting_setup
         WHERE admin_id = $1 AND store_id = $2`,
        [tenant.adminId, tenant.storeId],
      ),
      queryForStore(
        tenant.adminId,
        tenant.storeId,
        `SELECT business_type
         FROM smartstock_store_preferences
         WHERE admin_id = $1 AND store_id = $2`,
        [tenant.adminId, tenant.storeId],
      ),
      queryForStore(
        tenant.adminId,
        tenant.storeId,
        `SELECT COUNT(*)::int AS total_items,
                COUNT(*) FILTER (WHERE cost_price IS NULL OR cost_price <= 0)::int AS missing_costs
         FROM items
         WHERE admin_id = $1 AND store_id = $2 AND COALESCE(deleted, false) = false`,
        [tenant.adminId, tenant.storeId],
      ),
      queryForStore(
        tenant.adminId,
        tenant.storeId,
        `SELECT COUNT(*)::int AS total_expenses,
                COUNT(*) FILTER (WHERE NULLIF(BTRIM(expense_type), '') IS NULL)::int AS unclassified_expenses
         FROM smartstock_expenses
         WHERE admin_id = $1 AND store_id = $2`,
        [tenant.adminId, tenant.storeId],
      ),
      queryForStore(
        tenant.adminId,
        tenant.storeId,
        `SELECT COUNT(*)::int AS open_sales
         FROM smartstock_sales
         WHERE admin_id = $1 AND store_id = $2
           AND voided = false AND total > amount_paid`,
        [tenant.adminId, tenant.storeId],
      ),
      loadOpeningBatch(tenant.adminId, tenant.storeId),
      queryForStore(
        tenant.adminId,
        tenant.storeId,
        `SELECT session.id, session.count_date, session.status,
                session.item_count, session.created_at,
                session.status = 'approved'
                  AND NOT EXISTS (
                    SELECT 1
                    FROM smartstock_stock_count_entries AS entry
                    LEFT JOIN items AS item
                      ON item.id::text = entry.item_id
                     AND item.admin_id = session.admin_id
                     AND item.store_id = session.store_id
                     AND COALESCE(item.deleted, false) = false
                    WHERE entry.session_id = session.id
                      AND entry.admin_id = session.admin_id
                      AND entry.store_id = session.store_id
                      AND (item.id IS NULL OR item.quantity IS DISTINCT FROM entry.counted_quantity)
                  )
                  AND NOT EXISTS (
                    SELECT 1
                    FROM items AS item
                    WHERE item.admin_id = session.admin_id
                      AND item.store_id = session.store_id
                      AND COALESCE(item.deleted, false) = false
                      AND NOT EXISTS (
                        SELECT 1
                        FROM smartstock_stock_count_entries AS entry
                        WHERE entry.session_id = session.id
                          AND entry.admin_id = session.admin_id
                          AND entry.store_id = session.store_id
                          AND entry.item_id = item.id::text
                      )
                  ) AS inventory_matches
         FROM smartstock_stock_count_sessions AS session
         WHERE session.admin_id = $1 AND session.store_id = $2
         ORDER BY session.created_at DESC
         LIMIT 1`,
        [tenant.adminId, tenant.storeId],
      ),
    ]);

  const setup = mapSetup(setupResult.rows[0]);
  const inventory = inventoryResult.rows[0] || {};
  const expenses = expenseResult.rows[0] || {};
  const receivables = receivableResult.rows[0] || {};
  const latestStockCount = stockCountResult.rows[0] || null;
  res.json({
    businessProfile: {
      name: req.user.storeName || "",
      type: profileResult.rows[0]?.business_type || null,
    },
    defaultReportingStore: {
      id: tenant.storeId,
      name: req.user.storeName || "",
    },
    setup,
    openingBatch: batch,
    readiness: buildReadiness({
      setup,
      batch,
      businessName: req.user.storeName,
      businessType: profileResult.rows[0]?.business_type,
      inventory,
      expenses,
      receivables,
      latestStockCount,
    }),
  });
});

const saveSetup = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const setup = normalizeSetup(req.body);

  const result = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
    await lockAccountingSetup(client, tenant);
    const approved = await client.query(
      `SELECT id
       FROM smartstock_accounting_opening_balance_batches
       WHERE admin_id = $1 AND store_id = $2
         AND status IN ('pending_approval', 'approved')
       LIMIT 1`,
      [tenant.adminId, tenant.storeId],
    );
    if (approved.rows.length) {
      return {
        error: "Accounting configuration cannot be changed while opening balances are awaiting approval or already approved",
        statusCode: 409,
      };
    }
    const saved = await client.query(
      `INSERT INTO smartstock_accounting_setup (
         admin_id, store_id, financial_year_start, financial_year_end,
         reporting_currency, accounting_method, has_multiple_cash_accounts,
         uses_bank_accounts, uses_mobile_money_accounts, updated_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (admin_id, store_id) DO UPDATE SET
         financial_year_start = EXCLUDED.financial_year_start,
         financial_year_end = EXCLUDED.financial_year_end,
         reporting_currency = EXCLUDED.reporting_currency,
         accounting_method = EXCLUDED.accounting_method,
         has_multiple_cash_accounts = EXCLUDED.has_multiple_cash_accounts,
         uses_bank_accounts = EXCLUDED.uses_bank_accounts,
         uses_mobile_money_accounts = EXCLUDED.uses_mobile_money_accounts,
         updated_by = EXCLUDED.updated_by,
         updated_at = NOW()
       RETURNING financial_year_start, financial_year_end, reporting_currency,
                 accounting_method, has_multiple_cash_accounts,
                 uses_bank_accounts, uses_mobile_money_accounts, updated_at`,
      [
        tenant.adminId,
        tenant.storeId,
        setup.financialYearStart,
        setup.financialYearEnd,
        setup.reportingCurrency,
        setup.accountingMethod,
        setup.hasMultipleCashAccounts,
        setup.usesBankAccounts,
        setup.usesMobileMoneyAccounts,
        tenant.userId,
      ],
    );
    return { setup: mapSetup(saved.rows[0]) };
  });

  if (result.error) return res.status(result.statusCode).json({ message: result.error });
  res.json({ setup: result.setup });
});

const createOpeningBatch = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const effectiveDate = req.body?.effectiveDate;
  if (!validDate(effectiveDate)) {
    return res.status(400).json({ message: "Enter a valid opening balance date" });
  }
  const result = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
    await lockAccountingSetup(client, tenant);
    const existing = await client.query(
      `SELECT id::text, status
       FROM smartstock_accounting_opening_balance_batches
       WHERE admin_id = $1 AND store_id = $2
         AND status IN ('draft', 'pending_approval', 'approved')
       ORDER BY created_at DESC
       LIMIT 1`,
      [tenant.adminId, tenant.storeId],
    );
    if (existing.rows[0]?.status === "approved") {
      return { error: "Opening balances have already been approved", statusCode: 409 };
    }
    if (existing.rows[0]) return { id: existing.rows[0].id, created: false };

    const id = randomUUID();
    await client.query(
      `INSERT INTO smartstock_accounting_opening_balance_batches
         (id, admin_id, store_id, effective_date, entered_by)
       VALUES ($1,$2,$3,$4,$5)`,
      [id, tenant.adminId, tenant.storeId, effectiveDate, tenant.userId],
    );
    return { id, created: true };
  });
  if (result.error) return res.status(result.statusCode).json({ message: result.error });
  const batch = await loadOpeningBatch(tenant.adminId, tenant.storeId, result.id);
  res.status(result.created ? 201 : 200).json({ batch });
});

const saveOpeningBatch = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const batchId = String(req.params.batchId || "");
  const effectiveDate = req.body?.effectiveDate;
  const inputLines = req.body?.entries;
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) {
    return res.status(400).json({ message: "Invalid opening balance batch" });
  }
  if (!validDate(effectiveDate)) {
    return res.status(400).json({ message: "Enter a valid opening balance date" });
  }
  if (!Array.isArray(inputLines) || inputLines.length > 100) {
    return res.status(400).json({ message: "Provide up to 100 opening balance entries" });
  }
  let entries;
  try {
    entries = inputLines.map(normalizeOpeningLine);
  } catch (error) {
    return res.status(error.statusCode || 400).json({ message: error.message });
  }
  if (entries.some((entry) => entry.id && !/^[0-9a-f-]{36}$/i.test(entry.id))) {
    return res.status(400).json({ message: "Invalid opening balance entry identifier" });
  }
  const providedIds = entries.map((entry) => entry.id).filter(Boolean);
  if (new Set(providedIds).size !== providedIds.length) {
    return res.status(400).json({ message: "Opening balance entry identifiers must be unique" });
  }

  const result = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
    await lockAccountingSetup(client, tenant);
    const batchResult = await client.query(
      `SELECT id::text, status
       FROM smartstock_accounting_opening_balance_batches
       WHERE id = $1 AND admin_id = $2 AND store_id = $3
       FOR UPDATE`,
      [batchId, tenant.adminId, tenant.storeId],
    );
    const batch = batchResult.rows[0];
    if (!batch) return { error: "Opening balance batch not found", statusCode: 404 };
    if (!["draft", "rejected"].includes(batch.status)) {
      return { error: "Only a draft or rejected opening balance batch can be edited", statusCode: 409 };
    }

    const existingResult = await client.query(
      `SELECT id::text, entered_by
       FROM smartstock_accounting_opening_balance_lines
       WHERE batch_id = $1 AND admin_id = $2 AND store_id = $3`,
      [batchId, tenant.adminId, tenant.storeId],
    );
    const existing = new Map(existingResult.rows.map((row) => [row.id, row.entered_by]));
    if (providedIds.some((id) => !existing.has(id))) {
      return { error: "An opening balance entry does not belong to this draft", statusCode: 404 };
    }

    await client.query(
      `UPDATE smartstock_accounting_opening_balance_batches
       SET effective_date = $4, status = 'draft', updated_at = NOW()
       WHERE id = $1 AND admin_id = $2 AND store_id = $3`,
      [batchId, tenant.adminId, tenant.storeId, effectiveDate],
    );
    const idsToKeep = [];
    for (const entry of entries) {
      const id = entry.id || randomUUID();
      idsToKeep.push(id);
      if (entry.id) {
        await client.query(
          `UPDATE smartstock_accounting_opening_balance_lines
           SET account_key = $4, account_name = $5, response_status = $6,
               debit_amount = $7, credit_amount = $8, description = $9,
               supporting_reference = $10, modified_by = $11, updated_at = NOW()
           WHERE id = $1 AND batch_id = $2 AND admin_id = $3 AND store_id = $12`,
          [
            id, batchId, tenant.adminId, entry.accountKey, entry.accountName,
            entry.responseStatus, entry.debitAmount, entry.creditAmount,
            entry.description, entry.supportingReference, tenant.userId, tenant.storeId,
          ],
        );
      } else {
        await client.query(
          `INSERT INTO smartstock_accounting_opening_balance_lines (
             id, batch_id, admin_id, store_id, account_key, account_name,
             response_status, debit_amount, credit_amount, description,
             supporting_reference, entered_by, modified_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12)`,
          [
            id, batchId, tenant.adminId, tenant.storeId, entry.accountKey,
            entry.accountName, entry.responseStatus, entry.debitAmount,
            entry.creditAmount, entry.description, entry.supportingReference,
            tenant.userId,
          ],
        );
      }
    }
    await client.query(
      `DELETE FROM smartstock_accounting_opening_balance_lines
       WHERE batch_id = $1 AND admin_id = $2 AND store_id = $3
         AND NOT (id::text = ANY($4::text[]))`,
      [batchId, tenant.adminId, tenant.storeId, idsToKeep],
    );
    return { saved: true };
  });

  if (result.error) return res.status(result.statusCode).json({ message: result.error });
  const batch = await loadOpeningBatch(tenant.adminId, tenant.storeId, batchId);
  res.json({ batch });
});

const submitOpeningBatch = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const batchId = String(req.params.batchId || "");
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) {
    return res.status(400).json({ message: "Invalid opening balance batch" });
  }

  const result = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
    const validation = await getOpeningValidation(client, tenant, batchId);
    if (validation.error) return validation;
    if (validation.batch.status !== "draft" && validation.batch.status !== "rejected") {
      return { error: "Only a draft or rejected batch can be submitted", statusCode: 409 };
    }
    await client.query(
      `UPDATE smartstock_accounting_opening_balance_batches
       SET status = 'pending_approval', submitted_by = $4, submitted_at = NOW(),
           approved_by = NULL, approved_at = NULL, updated_at = NOW()
       WHERE id = $1 AND admin_id = $2 AND store_id = $3`,
      [batchId, tenant.adminId, tenant.storeId, tenant.userId],
    );
    return { submitted: true, totals: validation.totals };
  });

  if (result.error) {
    const issueSummary = result.issues?.length ? `: ${result.issues.join("; ")}` : "";
    return res.status(result.statusCode).json({
      message: `${result.error}${issueSummary}`,
      issues: result.issues,
      totals: result.totals,
    });
  }
  res.json(result);
});

const approveOpeningBatch = asyncHandler(async (req, res) => {
  const tenant = requireOwner(req, res);
  if (!tenant) return;
  const batchId = String(req.params.batchId || "");
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) {
    return res.status(400).json({ message: "Invalid opening balance batch" });
  }

  const result = await withStoreTransaction(tenant.adminId, tenant.storeId, async (client) => {
    const validation = await getOpeningValidation(client, tenant, batchId);
    if (validation.error) return validation;
    if (validation.batch.status !== "pending_approval") {
      return { error: "Only a submitted opening balance batch can be approved", statusCode: 409 };
    }
    await client.query(
      `UPDATE smartstock_accounting_opening_balance_batches
       SET status = 'approved', approved_by = $4, approved_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND admin_id = $2 AND store_id = $3`,
      [batchId, tenant.adminId, tenant.storeId, tenant.userId],
    );
    return { approved: true, totals: validation.totals };
  });

  if (result.error) {
    const issueSummary = result.issues?.length ? `: ${result.issues.join("; ")}` : "";
    return res.status(result.statusCode).json({
      message: `${result.error}${issueSummary}`,
      issues: result.issues,
      totals: result.totals,
    });
  }
  res.json(result);
});

module.exports = {
  OPENING_ACCOUNT_TYPES,
  normalizeSetup,
  normalizeOpeningLine,
  validateOpeningBalance,
  buildReadiness,
  getSetup,
  saveSetup,
  createOpeningBatch,
  saveOpeningBatch,
  submitOpeningBatch,
  approveOpeningBatch,
};
