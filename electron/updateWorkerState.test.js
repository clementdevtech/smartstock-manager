const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { readStatus, writeStatus } = require("./updateWorkerState");

test("background updater status is atomically persisted and read", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-update-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  writeStatus(directory, {
    state: "downloading",
    version: "2.0.3",
    percent: 42,
  });

  const status = readStatus(directory);
  const { updatedAt, ...value } = status;
  assert.deepEqual(value, {
    state: "downloading",
    version: "2.0.3",
    percent: 42,
  });
  assert.ok(Number.isFinite(updatedAt));
});

test("background updater status distinguishes missing and malformed state", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-update-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  assert.equal(readStatus(directory), null);
  fs.writeFileSync(path.join(directory, "background-update-status.json"), "not-json");
  assert.throws(() => readStatus(directory), SyntaxError);
});
