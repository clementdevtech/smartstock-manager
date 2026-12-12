const test = require("node:test");
const assert = require("node:assert/strict");
const toSafeCsv = require("../utils/csvExport");

test("CSV export neutralizes formula-like text while preserving numeric values", () => {
  const csv = toSafeCsv([{
    formula: "=HYPERLINK(\"https://example.invalid\",\"click\")",
    leadingWhitespace: " \t+SUM(1,2)",
    minusFormula: "-1+1",
    atFormula: "@SUM(A1:A2)",
    negativeAmount: "-12.50",
    positiveAmount: "+12.50",
    ordinaryText: "Fresh apples",
    numericAmount: -12.5,
  }]);

  assert.match(csv, /"'=HYPERLINK/);
  assert.match(csv, /"'\s\	\+SUM/);
  assert.match(csv, /"'-1\+1"/);
  assert.match(csv, /"'@SUM/);
  assert.match(csv, /-12\.50/);
  assert.match(csv, /\+12\.50/);
  assert.match(csv, /Fresh apples/);
  assert.match(csv, /-12\.5/);
});
