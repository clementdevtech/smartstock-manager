const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { test } = require("node:test");
const path = require("node:path");

function runEntry(env) {
  const calls = [];
  const source = readFileSync(path.join(__dirname, "main.js"), "utf8");
  runInNewContext(source, {
    process: { env },
    require: (name) => {
      calls.push(name);
      return name === "./updateWorker"
        ? { run: () => calls.push("worker-started") }
        : {};
    },
  });
  return calls;
}

test("the background updater starts in its isolated worker entry point", () => {
  assert.deepEqual(
    runEntry({ SMARTSTOCK_UPDATE_WORKER: "1" }),
    ["./updateWorker", "worker-started"],
  );
});

test("normal app launches do not enter background updater mode", () => {
  assert.deepEqual(runEntry({}), ["./mainApp"]);
});
