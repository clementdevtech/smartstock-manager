"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { templateCatalog } = require("../services/resourceCatalog");
const { generateTemplateDocument } = require("../utils/resourceDocuments");

const template = templateCatalog.find(({ id }) => id === "daily-cashbook");
const metadata = {
  businessType: "retail",
  storeName: "Test store",
  generatedAt: "2025-01-01T00:00:00.000Z",
};

test("cashbook template exports the declared formats with valid document signatures", async () => {
  const csv = await generateTemplateDocument(template, "csv", metadata);
  const xlsx = await generateTemplateDocument(template, "xlsx", metadata);
  const pdf = await generateTemplateDocument(template, "pdf", metadata);
  const docx = await generateTemplateDocument(template, "docx", metadata);

  assert.match(csv.toString("utf8"), /^"Date","Reference","Description"/);
  assert.equal(xlsx.subarray(0, 2).toString("ascii"), "PK");
  assert.equal(pdf.subarray(0, 4).toString("ascii"), "%PDF");
  assert.equal(docx.subarray(0, 2).toString("ascii"), "PK");
});

test("template document generator rejects unsupported formats", async () => {
  await assert.rejects(
    generateTemplateDocument(template, "exe", metadata),
    (error) => error.statusCode === 400,
  );
});
