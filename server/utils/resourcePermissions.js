"use strict";

const RESOURCE_ACTIONS = Object.freeze([
  { id: "view", label: "View" },
  { id: "generate", label: "Generate" },
  { id: "download", label: "Download" },
  { id: "print", label: "Print" },
]);

const RESOURCE_PERMISSION_GROUPS = Object.freeze([
  { id: "templates", label: "Business templates" },
  { id: "financial_reports", label: "Financial reports" },
  { id: "profit_loss", label: "Profit and loss" },
  { id: "balance_sheet", label: "Balance sheet" },
  { id: "cash_flow", label: "Cash flow" },
  { id: "inventory_reports", label: "Inventory reports" },
  { id: "inventory_valuation", label: "Inventory valuation" },
  { id: "stock_movements", label: "Stock movement reports" },
  { id: "stock_variance", label: "Stock-taking variance" },
  { id: "expiry_batches", label: "Expiry and batch reports" },
  { id: "sales_reports", label: "Sales reports" },
  { id: "customer_reports", label: "Customer reports" },
  { id: "customer_credit", label: "Customer credit reports" },
  { id: "supplier_reports", label: "Supplier reports" },
  { id: "supplier_payments", label: "Supplier payment reports" },
  { id: "expense_reports", label: "Expense reports" },
  { id: "payment_reconciliation", label: "Payment reconciliation" },
  { id: "employee_reports", label: "Employee reports" },
  { id: "payroll_documents", label: "Payroll-related documents" },
  { id: "compliance_resources", label: "Business compliance resources" },
].map((group) => Object.freeze({
  ...group,
  permissions: RESOURCE_ACTIONS.map((action) => ({
    id: `resource.${group.id}.${action.id}`,
    action: action.id,
    label: action.label,
  })),
})));

const RESOURCE_PERMISSION_IDS = new Set(
  RESOURCE_PERMISSION_GROUPS.flatMap((group) =>
    group.permissions.map((permission) => permission.id)
  )
);

function getResourcePermissionId(groupId, action) {
  return `resource.${groupId}.${action}`;
}

module.exports = {
  RESOURCE_ACTIONS,
  RESOURCE_PERMISSION_GROUPS,
  RESOURCE_PERMISSION_IDS,
  getResourcePermissionId,
};
