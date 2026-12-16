const { Parser } = require("json2csv");

const FORMULA_PREFIX = /^[\s\u0000-\u001f]*[=+\-@]/;
const NUMERIC_LITERAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function protectSpreadsheetValue(value) {
  if (typeof value !== "string" || !FORMULA_PREFIX.test(value)) return value;
  if (NUMERIC_LITERAL.test(value.trim())) return value;
  return `'${value}`;
}

function toSafeCsv(rows, fields) {
  const safeRows = rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([field, value]) => [field, protectSpreadsheetValue(value)])
    )
  );
  return new Parser(fields ? { fields } : undefined).parse(safeRows);
}

module.exports = toSafeCsv;
