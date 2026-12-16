# Accounting and Inventory Readiness — Code Audit

## Scope and evidence

This is a source/schema audit, not a review of a business's live financial
records. No opening balances or transaction values were inspected or inferred.
Operational PostgreSQL is tenant-routed through `queryForStore(adminId, storeId,
...)`; SQLite stores desktop/offline records and synchronization queues.

## Report gap analysis

| Report | Existing information | Missing information | Automatically recoverable | Owner input required |
|---|---|---|---|---|
| Profit and loss | `smartstock_sales` and SQLite `offline_sales` include sale totals, discounts, tax, payment status, amount paid, and item cost snapshots. `smartstock_expenses` / `local_expenses` include amount, currency, due/paid dates, and a free-form expense type. | No general ledger or account classifications; no recorded non-sales income; no sale-return/refund transaction model; expenses are not fully recognized by accounting method; purchase invoices and complete supplier liabilities are absent. | Sales and expense rows can be candidates for a controlled import if identity, date, currency, status, and cost data validate. A sale's stored cost snapshot is available, but missing/zero or inconsistent costs cannot be reconstructed reliably. | Choose a reporting start date, accounting method, account classifications, treatment of taxes/discounts, missing costs, refunds, and other income; review ambiguous historical rows. |
| Cash flow statement | Sale `amount_paid`, customer collection receipts, supplier payments, and paid expenses record some cash movements and methods. Provider intent and reconciliation metadata exist; cashier shift and Z-report tables exist in SQLite. | No durable business cash/bank/M-Pesa account ledger, transfers, opening/closing balances, complete statement reconciliation, or operating/investing/financing classifications. Bank-statement import in the Payments page is currently client-memory matching, not a persisted statement ledger. | Some sale receipts, supplier payments, and paid expenses can be mapped to operating movements after duplicate and settlement checks. Existing cashier/Z-report records are not a complete reconciled cash ledger. | Register accounts and provide opening balances, statements and unclassified movements; classify financing, investing, transfers, and non-operating activity; reconcile closing balances. |
| Balance sheet | Inventory quantities and recorded item costs; sale-derived receivables; manual customer-credit accounts/events; some supplier payments and expenses. | No chart of accounts, posted ledger, opening balances, fixed-asset register, loans, complete supplier payables, customer deposits, tax/payroll liabilities, or equity history. Customer credit and POS receivables are separate sources and are not reconciled. | Valid item costs/quantities and individually verified open receivables may be imported as candidates. Existing sales/expense totals are not a substitute for assets, liabilities, or equity. | Provide and approve the opening trial balance, cash/bank/M-Pesa, receivables, payables, inventory valuation, fixed assets, loans, taxes, employee liabilities, owner capital/drawings, and a verified starting date. |
| Stock-taking variance | `items`/`local_items` retain current quantity and product cost. `stock_movements` records deltas in SQLite; the existing `count` movement sets the current quantity and records only the difference. | No count session, immutable system-quantity snapshot, physical count record, missing-count state, recount/approval workflow, or reliable cross-device movement history. | Current quantity and cost can be snapshotted when a future count starts. Historical physical counts cannot be reconstructed from movement deltas. | Counters must enter physical quantities, identify missing/damaged/expired stock, and an authorized approver must review variance and adjustment reasons. |

## Data-source inventory

| Domain | Current source and limits |
|---|---|
| Sales | Tenant `smartstock_sales`; local `offline_sales` and `sale_items`; `syncSales` posts sales and collection receipts idempotently by IDs. Payment is represented by a single primary method and amount, not a full split-tender ledger. |
| Collections and payment verification | Tenant sale/receipt rows plus control-database `smartstock_payment_intents`; M-Pesa callbacks or manual staff reconciliation update settlement state. Payment intents are not a cash-account ledger. |
| Cash and bank | `cashier_shifts`, `z_reports`, and `bank_statement_rows` are SQLite tables. The current bank statement import/matcher is transient UI state; no persisted reconciliation record was found. |
| Expenses and supplier payments | SQLite `local_expenses` / `supplier_payments`, synchronized to tenant `smartstock_expenses` / `smartstock_supplier_payments`. Expense type is free-form; supplier payment is not linked to an invoice or payable balance. |
| Purchases and payables | No purchase invoice, purchase-order receiving ledger, or accounts-payable balance table was found. A stock `receive` movement may update weighted-average item cost, but does not establish a supplier liability. |
| Customer credit | POS sale receivables and separate `smartstock_customer_credit_accounts` / `smartstock_customer_credit_events` exist. The two balances are not yet reconciled into one accounts-receivable ledger. |
| Returns and refunds | No refund/return-of-sale workflow was found. `deleteSale` soft-deletes and restores stock; it is a void, not a refund. An inventory `return` movement changes stock but does not record a financial refund. |
| Inventory and stock movement | `items` and local cached items store quantity, cost, selling/stock units and package conversion fields. Stock movements are SQLite-only and are not covered by the current sync workers. Existing sales/count logic can operate on quantities without preserving both unit-level count inputs. |
| Employees and payroll | Employee directory and expense/advance fields exist. No payroll run, wage liability, statutory deduction, or payroll posting model was found. |
| Accounting | A tenant-scoped setup and opening-balance draft/approval workflow is present in migration 012. Migration 013 adds immutable stock-count snapshots and approval. No chart of accounts, posted journal entries/lines, financial-account mapping, or reconciliation ledger exists yet. |

## Existing report behavior

- The Resource Centre correctly labels its operating summary as incomplete and
  keeps profit-and-loss, balance-sheet, cash-flow, and stock-variance reports
  unavailable until their source data exists.
- The legacy `/api/reports/balance-sheet` handler previously returned sales
  profit less paid expenses under a balance-sheet endpoint. It now returns HTTP
  501 until verified balances and a posted ledger exist.
- The existing financial summary is a useful operational indicator, not a
  ledger-backed or reconciled financial statement.

## Phase 1 acceptance baseline

Before any report is activated, readiness must be calculated from tenant/store
records and must distinguish missing, incomplete, unclassified, unreconciled,
pending approval, and verified data. Zero is an explicit entered value; a
missing row is never interpreted as zero. Historical records that cannot be
mapped safely require owner/accountant review or a new verified starting date.

## Phase 1 implementation state

- Implemented: owner-only Accounting Setup page, tenant-routed configuration
  storage, explicit opening-balance responses, save-and-continue drafts,
  debit/credit validation, approval metadata, and database guards that make
  approved opening balances immutable.
- Implemented: readiness items use store-scoped inventory, expense, and
  receivable counts. The four accounting/inventory reports remain unavailable
  with their missing prerequisites and action links; no readiness percentage
  is fabricated.
- Clarified: the existing operational profit summary remains available but is
  labeled as an indicator, not a verified P&L or cash-flow statement; its
  missing returns, income, reconciliation, and expense coverage is disclosed.
- Automated tested: owner access, authenticated tenant/store scoping,
  configured tenant database failure behavior, explicit zero handling,
  completeness and balance validation, and the disabled legacy balance-sheet
  response.
- Not implemented in this phase: chart of accounts, posted general ledger,
  finance-account registration/reconciliation, stock-count sessions,
  transaction posting, refunds, and verified financial statements.
- Limitations: setup requires the tenant PostgreSQL database to be available;
  document attachments and separate manager/accountant approval permissions
  are not available. Business name/type reuse the existing store profile, and
  setup is scoped to the currently selected store.
- No production tenant migration was applied and no live financial values were
  inspected or imported.

## Phase 2 stock-count implementation state

- Implemented: owner-only tenant-routed stock-count sessions capture a
  transaction-consistent snapshot of active item IDs, SKUs, names, units, and
  system quantities. Each physical quantity remains blank until entered;
  explicit zero is accepted.
- Implemented: draft save, variance-reason validation, submission, rejection,
  and approval. Approved session and entry records are immutable. Approval
  locks current inventory, rejects added/deleted/changed items, then applies
  only non-zero variances and increments item versions in the same tenant
  transaction.
- Implemented: the desktop API blocks count creation and approval while any
  local inventory changes for that authenticated store remain pending or in
  conflict. This phase is online-only; no local offline count queue or
  synchronization exists.
- Limitation: the store owner performs both submission and approval; separate
  counter/reviewer permissions are deferred. Count history is recorded but the
  stock-variance report remains unavailable until reporting validation is
  implemented.
- Automated tests cover owner/tenant access, snapshot creation, empty
  inventory rejection, explicit physical values, required variance reasons,
  stale-snapshot rejection, and applying only changed quantities. Migration
  013 has not been applied to a production tenant.
