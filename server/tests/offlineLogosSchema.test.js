const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-offline-logos-"));
process.env.SMARTSTOCK_APP_DATA = dataDir;
const db = require("../sqlite");

test("SQLite initializes the table used to queue offline logos", (t) => {
  t.after(() => {
    db.raw.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  db.run(
    "INSERT INTO offline_logos (store_name, local_path) VALUES (?, ?)",
    ["Main Store", "C:\\logos\\store.png"]
  );

  const [logo] = db.all("SELECT * FROM offline_logos");
  assert.equal(logo.store_name, "Main Store");
  assert.equal(logo.local_path, "C:\\logos\\store.png");
  assert.equal(logo.syncStatus, "pending");
  assert.ok(logo.createdAt);
});
