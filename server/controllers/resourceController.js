"use strict";

const asyncHandler = require("express-async-handler");
const { dbStatus } = require("../config/db");
const sqlite = require("../sqlite");
const { queryForStore } = require("../services/storeDatabase");
const {
  BUSINESS_TYPES,
  reportCatalog,
  templateCatalog,
} = require("../services/resourceCatalog");
const { getFinancialSummaryData } = require("./reportController");
const {
  MIME_TYPES,
  MAX_DOCUMENT_ROWS,
  generateReportDocument,
  generateTemplateDocument,
} = require("../utils/resourceDocuments");
const { getResourcePermissionId } = require("../utils/resourcePermissions");

const MAX_QUERY_ROWS = MAX_DOCUMENT_ROWS + 1;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const REPORT_COLUMNS = Object.freeze({
  currentStock: [
    { key: "sku", label: "SKU" },
    { key: "barcode", label: "Barcode" },
    { key: "name", label: "Product" },
    { key: "category", label: "Category" },
    { key: "quantity", label: "Stock quantity" },
    { key: "stockUnit", label: "Stock unit" },
    { key: "lowStockThreshold", label: "Minimum stock" },
    { key: "stockStatus", label: "Stock status" },
    { key: "storageLocation", label: "Storage location" },
  ],
  valuation: [
    { key: "sku", label: "SKU" },
    { key: "barcode", label: "Barcode" },
    { key: "name", label: "Product" },
    { key: "category", label: "Category" },
    { key: "quantity", label: "Stock quantity" },
    { key: "stockUnit", label: "Stock unit" },
    { key: "costPrice", label: "Recorded purchase cost" },
    { key: "knownStockValueAtCost", label: "Known stock value at cost" },
    { key: "retailPrice", label: "Selling price" },
    { key: "potentialSalesValue", label: "Potential sales value" },
    { key: "expectedGrossMargin", label: "Expected gross margin" },
    { key: "costStatus", label: "Cost data status" },
    { key: "storageLocation", label: "Storage location" },
  ],
  movements: [
    { key: "createdAt", label: "Date" },
    { key: "sku", label: "SKU" },
    { key: "name", label: "Product" },
    { key: "movementType", label: "Movement type" },
    { key: "quantity", label: "Quantity change" },
    { key: "unit", label: "Stock unit" },
    { key: "unitCost", label: "Unit cost" },
    { key: "supplierName", label: "Supplier" },
    { key: "createdBy", label: "Recorded by" },
    { key: "notes", label: "Notes" },
  ],
  variance: [
    { key: "createdAt", label: "Count date" },
    { key: "sku", label: "SKU" },
    { key: "name", label: "Product" },
    { key: "systemQuantity", label: "System quantity" },
    { key: "physicalQuantity", label: "Physical quantity" },
    { key: "difference", label: "Difference" },
    { key: "unit", label: "Stock unit" },
    { key: "unitCost", label: "Unit cost" },
    { key: "financialVariance", label: "Financial variance" },
    { key: "createdBy", label: "Counted by" },
  ],
  expiry: [
    { key: "name", label: "Product" },
    { key: "sku", label: "SKU" },
    { key: "batchNumber", label: "Batch number" },
    { key: "expiryDate", label: "Expiry date" },
    { key: "quantity", label: "Quantity" },
    { key: "stockUnit", label: "Stock unit" },
    { key: "knownStockValueAtCost", label: "Known stock value at cost" },
    { key: "expiryStatus", label: "Expiry status" },
  ],
  expenses: [
    { key: "date", label: "Date" },
    { key: "expenseType", label: "Category" },
    { key: "name", label: "Description" },
    { key: "amount", label: "Amount" },
    { key: "currency", label: "Currency" },
    { key: "paymentMethod", label: "Payment method" },
    { key: "supplierName", label: "Supplier" },
    { key: "recordedBy", label: "Recorded by" },
  ],
  financial: [
    { key: "currency", label: "Currency" },
    { key: "revenue", label: "Sales revenue before tax" },
    { key: "taxCollected", label: "Tax collected" },
    { key: "grossProfit", label: "Gross profit" },
    { key: "expenses", label: "Paid operating expenses" },
    { key: "netProfit", label: "Net profit on current basis" },
    { key: "receivables", label: "Outstanding customer balances" },
    { key: "collected", label: "Cash collected in period" },
    { key: "supplierPayments", label: "Supplier payments" },
    { key: "transactions", label: "Sales transactions" },
  ],
  dailySales: [
    { key: "date", label: "Date" },
    { key: "currency", label: "Currency" },
    { key: "revenue", label: "Sales revenue" },
  ],
});

function getTenant(req) {
  const adminId = req.user?.adminId || req.user?.id;
  const storeId = req.user?.storeId;
  if (!adminId || !storeId) {
    throw Object.assign(new Error("A store is required to access business resources"), {
      statusCode: 400,
    });
  }
  return { adminId: String(adminId), storeId: String(storeId) };
}

function hasPermission(req, group, action) {
  if (String(req.user?.role || "").toLowerCase() === "admin") return true;
  return Array.isArray(req.user?.permissions) &&
    req.user.permissions.includes(getResourcePermissionId(group, action));
}

function requirePermissions(req, res, group, actions) {
  if (String(req.user?.role || "").toLowerCase() === "admin") return true;
  if (actions.every((action) => hasPermission(req, group, action))) return true;
  res.status(403).json({ message: "You do not have permission to access this resource" });
  return false;
}

function validDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function getPeriod(query = {}) {
  const currentMonth = new Date().toISOString().slice(0, 7);
  const from = String(query.from || `${currentMonth}-01`);
  const to = String(query.to || new Date().toISOString().slice(0, 10));
  if (!validDate(from) || !validDate(to) || from > to) {
    throw Object.assign(new Error("Provide a valid date range"), { statusCode: 400 });
  }
  return { from, to };
}

function parseSupplier(value) {
  if (value && typeof value === "object") return value.name || value.supplierName || "";
  if (typeof value !== "string" || !value) return "";
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object"
      ? parsed.name || parsed.supplierName || ""
      : value;
  } catch {
    return value;
  }
}

function toNumberOrNull(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function decimalToScaled(value, scale = 4) {
  const stringValue = String(value ?? "").trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(stringValue);
  if (!match) return null;
  const sign = match[1] === "-" ? -1n : 1n;
  const fraction = (match[3] || "").padEnd(scale, "0").slice(0, scale);
  return sign * (BigInt(match[2]) * (10n ** BigInt(scale)) + BigInt(fraction || "0"));
}

function productToMoney(cost, quantity) {
  const costUnits = decimalToScaled(cost);
  const quantityUnits = decimalToScaled(quantity);
  if (costUnits == null || quantityUnits == null || costUnits < 0n || quantityUnits < 0n) {
    return null;
  }
  const divisor = 100_000_000n;
  const cents = (costUnits * quantityUnits * 100n + divisor / 2n) / divisor;
  return Number(cents) / 100;
}

function stockStatus(quantity, threshold) {
  if (quantity <= 0) return "out_of_stock";
  if (quantity < threshold) return "low_stock";
  return "in_stock";
}

function normalizeItem(row) {
  const quantity = toNumberOrNull(row.quantity);
  const threshold = toNumberOrNull(row.low_stock_threshold ?? row.lowStockThreshold);
  const costPrice = toNumberOrNull(row.cost_price ?? row.costPrice);
  const retailPrice = toNumberOrNull(row.retail_price ?? row.retailPrice);
  const unitsPerPackage = toNumberOrNull(row.units_per_package ?? row.unitsPerPackage) ?? 1;
  const stockUnit = String(row.stock_unit || row.stockUnit || row.unit || "pcs");
  const sellingUnit = String(row.selling_unit || row.sellingUnit || stockUnit);
  const conversionVerified = stockUnit === sellingUnit || unitsPerPackage === 1;
  const costStatus = costPrice == null || costPrice <= 0
    ? "missing_or_zero_cost"
    : !conversionVerified
      ? "unit_conversion_unverified"
      : "valid";
  const knownStockValueAtCost = costStatus === "valid"
    ? productToMoney(costPrice, quantity)
    : null;
  const potentialSalesValue = retailPrice != null && retailPrice >= 0 && conversionVerified
    ? productToMoney(retailPrice, quantity)
    : null;

  return {
    id: String(row.id ?? row.postgres_id ?? ""),
    sku: row.sku || "",
    barcode: row.barcode || "",
    name: row.name || "",
    category: row.category || "",
    quantity: quantity ?? 0,
    stockUnit,
    sellingUnit,
    unitsPerPackage,
    lowStockThreshold: threshold ?? 0,
    costPrice,
    retailPrice,
    knownStockValueAtCost,
    potentialSalesValue,
    expectedGrossMargin: knownStockValueAtCost != null && potentialSalesValue != null
      ? Number((potentialSalesValue - knownStockValueAtCost).toFixed(2))
      : null,
    costStatus,
    stockStatus: stockStatus(quantity ?? 0, threshold ?? 0),
    storageLocation: row.storage_location || row.storageLocation || "",
    batchNumber: row.batch_number || row.batchNumber || "",
    expiryDate: row.expiry_date || row.expiryDate || "",
    supplier: parseSupplier(row.supplier),
  };
}

async function loadInventoryRows(tenant, query) {
  const productId = query.productId ? String(query.productId) : null;
  const category = query.category ? String(query.category) : null;
  if (productId && productId.length > 128) {
    throw Object.assign(new Error("Product filter is too long"), { statusCode: 400 });
  }
  if (category && category.length > 120) {
    throw Object.assign(new Error("Category filter is too long"), { statusCode: 400 });
  }

  if (dbStatus().connected) {
    const values = [tenant.adminId, tenant.storeId];
    const conditions = [
      "admin_id::text = $1",
      "store_id::text = $2",
      "COALESCE(deleted, false) = false",
    ];
    if (productId) {
      values.push(productId);
      conditions.push(`(id::text = $${values.length} OR sku = $${values.length})`);
    }
    if (category) {
      values.push(category);
      conditions.push(`category = $${values.length}`);
    }
    values.push(MAX_QUERY_ROWS);
    const result = await queryForStore(
      tenant.adminId,
      tenant.storeId,
      `SELECT id::text AS id, sku, barcode, name, category, cost_price,
              retail_price, quantity, low_stock_threshold, stock_unit,
              selling_unit, units_per_package, package_unit, batch_number,
              expiry_date, storage_location, supplier
       FROM items
       WHERE ${conditions.join(" AND ")}
       ORDER BY name
       LIMIT $${values.length}`,
      values,
    );
    if (result.rows.length > MAX_DOCUMENT_ROWS) {
      throw Object.assign(new Error("Too many inventory rows. Narrow the product or category filter."), {
        statusCode: 413,
      });
    }
    return { rows: result.rows.map(normalizeItem), source: "tenant_postgresql" };
  }

  const values = [tenant.adminId, tenant.storeId];
  const conditions = ["adminId = ?", "storeId = ?", "deleted = 0"];
  if (productId) {
    conditions.push("(CAST(id AS TEXT) = ? OR postgres_id = ? OR sku = ?)");
    values.push(productId, productId, productId);
  }
  if (category) {
    conditions.push("category = ?");
    values.push(category);
  }
  values.push(MAX_QUERY_ROWS);
  const rows = sqlite.all(
    `SELECT id, postgres_id, sku, barcode, name, category, cost_price,
            retail_price, quantity, low_stock_threshold, stock_unit,
            selling_unit, units_per_package, package_unit, batch_number,
            expiry_date, storage_location, supplier
     FROM local_items
     WHERE ${conditions.join(" AND ")}
     ORDER BY name
     LIMIT ?`,
    values,
  );
  if (rows.length > MAX_DOCUMENT_ROWS) {
    throw Object.assign(new Error("Too many inventory rows. Narrow the product or category filter."), {
      statusCode: 413,
    });
  }
  return { rows: rows.map(normalizeItem), source: "application_sqlite" };
}

function filterInventoryRows(rows, reportType) {
  if (reportType === "low-stock") {
    return rows.filter((item) => item.quantity > 0 && item.quantity < item.lowStockThreshold);
  }
  if (reportType === "out-of-stock") {
    return rows.filter((item) => item.quantity <= 0);
  }
  if (reportType === "expiry-batches") {
    return rows.filter((item) => item.batchNumber || item.expiryDate);
  }
  return rows;
}

function knownStockValue(rows) {
  let cents = 0n;
  let validCount = 0;
  let missingCostCount = 0;
  let invalidUnitCount = 0;
  for (const row of rows) {
    if (row.costStatus === "valid" && row.knownStockValueAtCost != null) {
      cents += BigInt(Math.round(row.knownStockValueAtCost * 100));
      validCount += 1;
    } else if (row.costStatus === "unit_conversion_unverified") {
      invalidUnitCount += 1;
    } else {
      missingCostCount += 1;
    }
  }
  return {
    knownStockValueAtCost: Number(cents) / 100,
    validCostProductCount: validCount,
    missingOrZeroCostProductCount: missingCostCount,
    unitConversionUnverifiedProductCount: invalidUnitCount,
    completeness: missingCostCount || invalidUnitCount ? "incomplete" : "complete",
  };
}

async function loadMovements(tenant, query) {
  const { from, to } = getPeriod(query);
  const params = [tenant.adminId, tenant.storeId, from, to, MAX_QUERY_ROWS];
  const rows = sqlite.all(
    `SELECT m.movementId, m.itemId, m.movementType, m.quantity, m.unitCost,
            m.supplierName, m.createdBy, m.notes, m.createdAt,
            i.sku, i.name, i.stock_unit
     FROM stock_movements m
     LEFT JOIN local_items i
       ON i.id = m.itemId AND i.adminId = m.adminId AND i.storeId = m.storeId
     WHERE m.adminId = ? AND m.storeId = ?
       AND DATE(m.createdAt) BETWEEN DATE(?) AND DATE(?)
     ORDER BY m.createdAt, m.id
     LIMIT ?`,
    params,
  );
  if (rows.length > MAX_DOCUMENT_ROWS) {
    throw Object.assign(new Error("Too many stock movements. Narrow the date range."), {
      statusCode: 413,
    });
  }
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt,
    quantity: toNumberOrNull(row.quantity) ?? 0,
    unitCost: toNumberOrNull(row.unitCost),
    unit: row.stock_unit || "",
  }));
}

async function loadCountVariance(tenant, query) {
  const { from, to } = getPeriod(query);
  const rows = sqlite.all(
    `SELECT m.movementId, m.itemId, m.movementType, m.quantity, m.unitCost,
            m.createdBy, m.createdAt, i.sku, i.name, i.stock_unit
     FROM stock_movements m
     LEFT JOIN local_items i
       ON i.id = m.itemId AND i.adminId = m.adminId AND i.storeId = m.storeId
     WHERE m.adminId = ? AND m.storeId = ? AND m.movementType = 'count'
       AND DATE(m.createdAt) BETWEEN DATE(?) AND DATE(?)
     ORDER BY m.createdAt DESC, m.id DESC
     LIMIT ?`,
    [tenant.adminId, tenant.storeId, from, to, MAX_QUERY_ROWS],
  );
  if (rows.length > MAX_DOCUMENT_ROWS) {
    throw Object.assign(new Error("Too many stock counts. Narrow the date range."), {
      statusCode: 413,
    });
  }
  return rows;
}

function getExpiryStatus(expiryDate) {
  if (!validDate(String(expiryDate || ""))) return "invalid_expiry_date";
  const daysUntilExpiry = Math.floor(
    (Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) /
    (24 * 60 * 60 * 1000)
  );
  if (daysUntilExpiry < 0) return "expired";
  if (daysUntilExpiry <= 30) return "expiring_within_30_days";
  return "not_expired";
}

async function buildReport(report, req, tenant) {
  const period = getPeriod(req.query);
  if (report.reportType === "current-stock" ||
      report.reportType === "inventory-valuation" ||
      report.reportType === "low-stock" ||
      report.reportType === "out-of-stock" ||
      report.reportType === "expiry-batches") {
    const inventory = await loadInventoryRows(tenant, req.query);
    let rows = filterInventoryRows(inventory.rows, report.reportType);
    let columns = REPORT_COLUMNS.currentStock;
    const warnings = [];

    if (report.reportType === "inventory-valuation") {
      columns = REPORT_COLUMNS.valuation;
      const summary = knownStockValue(rows);
      if (summary.completeness !== "complete") {
        warnings.push("Known value excludes products with missing/zero cost or unverified unit conversion.");
      }
      return {
        rows: rows.map((item) => ({
          sku: item.sku,
          barcode: item.barcode,
          name: item.name,
          category: item.category,
          quantity: item.quantity,
          stockUnit: item.stockUnit,
          costPrice: item.costPrice,
          knownStockValueAtCost: item.knownStockValueAtCost,
          retailPrice: item.retailPrice,
          potentialSalesValue: item.potentialSalesValue,
          expectedGrossMargin: item.expectedGrossMargin,
          costStatus: item.costStatus,
          storageLocation: item.storageLocation,
        })),
        columns,
        summary,
        warnings: [
          `Source: ${inventory.source}`,
          `Report date: ${new Date().toISOString()}`,
          ...warnings,
        ],
        period,
      };
    }

    if (report.reportType === "expiry-batches") {
      columns = REPORT_COLUMNS.expiry;
      rows = rows.map((item) => ({
        name: item.name,
        sku: item.sku,
        batchNumber: item.batchNumber,
        expiryDate: item.expiryDate,
        quantity: item.quantity,
        stockUnit: item.stockUnit,
        knownStockValueAtCost: item.knownStockValueAtCost,
        expiryStatus: item.expiryDate ? getExpiryStatus(item.expiryDate) : "expiry_date_not_recorded",
      }));
      return {
        rows,
        columns,
        summary: { productsWithBatchOrExpiryData: rows.length },
        warnings: [`Source: ${inventory.source}`, "Only batch and expiry values present in inventory records are reported."],
        period,
      };
    }

    const output = rows.map((item) => ({
      sku: item.sku,
      barcode: item.barcode,
      name: item.name,
      category: item.category,
      quantity: item.quantity,
      stockUnit: item.stockUnit,
      lowStockThreshold: item.lowStockThreshold,
      stockStatus: item.stockStatus,
      storageLocation: item.storageLocation,
    }));
    return {
      rows: output,
      columns,
      summary: { productCount: output.length },
      warnings: [`Source: ${inventory.source}`, "Reserved quantities are not tracked and are not included."],
      period,
    };
  }

  if (report.reportType === "stock-movements") {
    const rows = await loadMovements(tenant, req.query);
    return {
      rows,
      columns: REPORT_COLUMNS.movements,
      summary: { movementCount: rows.length },
      warnings: [
        "Movement history is sourced from the application's SQLite database; cross-device completeness is not verified.",
        `Period: ${period.from} to ${period.to}`,
      ],
      period,
    };
  }

  if (report.reportType === "stock-taking-variance") {
    throw Object.assign(new Error(report.unavailableReason), { statusCode: 501 });
  }

  if (report.reportType === "financial-summary" || report.reportType === "daily-sales") {
    const summary = await getFinancialSummaryData({ ...tenant, ...period });
    if (report.reportType === "daily-sales") {
      return {
        rows: summary.dailySales,
        columns: REPORT_COLUMNS.dailySales,
        summary: { paymentBreakdown: summary.paymentBreakdown },
        warnings: [
          "Payment breakdown is aggregated for the whole selected period, not by day.",
          ...report.limitations,
        ],
        period,
      };
    }
    return {
      rows: summary.byCurrency,
      columns: REPORT_COLUMNS.financial,
      summary: { basis: summary.basis },
      warnings: report.limitations,
      period,
    };
  }

  if (report.reportType === "expenses") {
    const { from, to } = period;
    let rows;
    let source;
    if (dbStatus().connected) {
      const result = await queryForStore(
        tenant.adminId,
        tenant.storeId,
        `SELECT id, expense_type AS "expenseType", name, amount, currency,
                payment_method AS "paymentMethod", supplier_name AS "supplierName",
                created_by AS "recordedBy", COALESCE(paid_at, created_at) AS date
         FROM smartstock_expenses
         WHERE admin_id = $1 AND store_id = $2
           AND DATE(COALESCE(paid_at, created_at)) BETWEEN $3::date AND $4::date
         ORDER BY COALESCE(paid_at, created_at)
         LIMIT $5`,
        [tenant.adminId, tenant.storeId, from, to, MAX_QUERY_ROWS],
      );
      rows = result.rows;
      source = "tenant_postgresql";
    } else {
      rows = sqlite.all(
        `SELECT id, expenseType, name, amount, currency, paymentMethod,
                supplierName, createdBy AS recordedBy, COALESCE(paidAt, createdAt) AS date
         FROM local_expenses
         WHERE adminId = ? AND storeId = ?
           AND DATE(COALESCE(paidAt, createdAt)) BETWEEN DATE(?) AND DATE(?)
         ORDER BY COALESCE(paidAt, createdAt)
         LIMIT ?`,
        [tenant.adminId, tenant.storeId, from, to, MAX_QUERY_ROWS],
      );
      source = "application_sqlite";
    }
    if (rows.length > MAX_DOCUMENT_ROWS) {
      throw Object.assign(new Error("Too many expenses. Narrow the date range."), {
        statusCode: 413,
      });
    }
    return {
      rows,
      columns: REPORT_COLUMNS.expenses,
      summary: { expenseCount: rows.length },
      warnings: [`Source: ${source}`],
      period,
    };
  }

  throw Object.assign(new Error("This report is not implemented"), { statusCode: 501 });
}

function visibleEntry(req, entry) {
  const permitted = hasPermission(req, entry.permissionGroup, "view");
  if (!permitted) return null;
  const available = entry.status !== "unavailable";
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    category: entry.category,
    kind: entry.kind || "report",
    businessTypes: entry.businessTypes,
    formats: entry.formats,
    status: entry.status || "available",
    unavailableReason: entry.unavailableReason || null,
    limitations: entry.limitations || [],
    permissions: {
      view: true,
      generate: available && hasPermission(req, entry.permissionGroup, "generate"),
      download: available &&
        hasPermission(req, entry.permissionGroup, "generate") &&
        hasPermission(req, entry.permissionGroup, "download"),
      print: available &&
        hasPermission(req, entry.permissionGroup, "generate") &&
        hasPermission(req, entry.permissionGroup, "print"),
    },
  };
}

function getVisibleTemplate(templateId, businessType) {
  const template = templateCatalog.find((item) =>
    item.id === templateId && item.businessTypes.includes(businessType)
  );
  if (!template) {
    throw Object.assign(new Error("Template not found for this business profile"), {
      statusCode: 404,
    });
  }
  return template;
}

function getVisibleReport(reportId, businessType) {
  const report = reportCatalog.find((item) =>
    item.id === reportId &&
    (!item.businessTypes || item.businessTypes.includes(businessType))
  );
  if (!report) {
    throw Object.assign(new Error("Report not found for this business profile"), {
      statusCode: 404,
    });
  }
  return report;
}

async function getBusinessType(tenant) {
  let businessType;
  if (dbStatus().connected) {
    const result = await queryForStore(
      tenant.adminId,
      tenant.storeId,
      `SELECT business_type
       FROM smartstock_store_preferences
       WHERE admin_id = $1 AND store_id = $2`,
      [tenant.adminId, tenant.storeId],
    );
    businessType = result.rows[0]?.business_type || "retail";
  } else {
    const cached = sqlite.get(
      `SELECT businessType FROM local_store_preferences
       WHERE adminId = ? AND storeId = ?`,
      [tenant.adminId, tenant.storeId],
    );
    businessType = cached?.businessType || "retail";
  }
  if (!BUSINESS_TYPES.includes(businessType)) {
    throw new Error("The stored business profile is not supported");
  }
  return businessType;
}

function getMetadata(req, businessType, period) {
  return {
    storeName: req.user.storeName || "Current store",
    businessType,
    generatedAt: new Date().toISOString(),
    period: period ? `${period.from} to ${period.to}` : null,
  };
}

function fileName(id, format) {
  return `smartstock-${id}.${format}`;
}

function sendFile(res, buffer, id, format, inline = false) {
  res.status(200);
  res.setHeader("Content-Type", MIME_TYPES[format]);
  res.setHeader(
    "Content-Disposition",
    `${inline ? "inline" : "attachment"}; filename="${fileName(id, format)}"`,
  );
  res.setHeader("Content-Length", String(buffer.length));
  res.end(buffer);
}

const getCatalog = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const businessType = await getBusinessType(tenant);
  const templates = templateCatalog
    .filter((entry) => entry.businessTypes.includes(businessType))
    .map((entry) => visibleEntry(req, entry))
    .filter(Boolean);
  const reports = reportCatalog
    .filter((entry) => !entry.businessTypes || entry.businessTypes.includes(businessType))
    .map((entry) => visibleEntry(req, entry))
    .filter(Boolean);
  res.json({ businessType, templates, reports });
});

const previewTemplate = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const businessType = await getBusinessType(tenant);
  const template = getVisibleTemplate(req.params.id, businessType);
  if (!requirePermissions(req, res, template.permissionGroup, ["view", "generate"])) return;
  res.json({
    id: template.id,
    name: template.name,
    description: template.description,
    columns: template.columns,
    formats: template.formats,
  });
});

const downloadTemplate = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const businessType = await getBusinessType(tenant);
  const template = getVisibleTemplate(req.params.id, businessType);
  if (!requirePermissions(req, res, template.permissionGroup, ["view", "generate", "download"])) return;
  const format = String(req.query.format || "");
  const metadata = getMetadata(req, businessType);
  const buffer = await generateTemplateDocument(template, format, metadata);
  sendFile(res, buffer, template.id, format);
});

const getReport = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const businessType = await getBusinessType(tenant);
  const report = getVisibleReport(req.params.id, businessType);
  if (!requirePermissions(req, res, report.permissionGroup, ["view", "generate"])) return;
  if (report.status === "unavailable") {
    return res.status(501).json({
      message: report.unavailableReason,
      status: "NOT IMPLEMENTED",
    });
  }
  const data = await buildReport(report, req, tenant);
  res.json({
    report: { id: report.id, name: report.name, description: report.description },
    generatedAt: new Date().toISOString(),
    period: data.period,
    rows: data.rows,
    columns: data.columns,
    summary: data.summary,
    warnings: data.warnings || [],
  });
});

const downloadReport = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const businessType = await getBusinessType(tenant);
  const report = getVisibleReport(req.params.id, businessType);
  if (!requirePermissions(req, res, report.permissionGroup, ["view", "generate", "download"])) return;
  if (report.status === "unavailable") {
    return res.status(501).json({
      message: report.unavailableReason,
      status: "NOT IMPLEMENTED",
    });
  }
  const data = await buildReport(report, req, tenant);
  const format = String(req.query.format || "");
  const buffer = await generateReportDocument(
    report,
    data,
    format,
    getMetadata(req, businessType, data.period),
  );
  sendFile(res, buffer, report.id, format);
});

const printReport = asyncHandler(async (req, res) => {
  const tenant = getTenant(req);
  const businessType = await getBusinessType(tenant);
  const report = getVisibleReport(req.params.id, businessType);
  if (!requirePermissions(req, res, report.permissionGroup, ["view", "generate", "print"])) return;
  if (report.status === "unavailable") {
    return res.status(501).json({
      message: report.unavailableReason,
      status: "NOT IMPLEMENTED",
    });
  }
  const data = await buildReport(report, req, tenant);
  const buffer = await generateReportDocument(
    report,
    data,
    "pdf",
    getMetadata(req, businessType, data.period),
  );
  sendFile(res, buffer, report.id, "pdf", true);
});

module.exports = {
  getCatalog,
  previewTemplate,
  downloadTemplate,
  getReport,
  downloadReport,
  printReport,
  buildReport,
  loadInventoryRows,
  productToMoney,
};
