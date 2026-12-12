"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const BetterSqlite3 = require("better-sqlite3");
const { restoreDatabaseFromBackup } = require("../sqlite");

function createDatabase(filePath, schema) {
  const database = new BetterSqlite3(filePath);
  database.pragma("foreign_keys = ON");
  database.exec(schema);
  return database;
}

test("SQLite restore replaces data transactionally and preserves the live connection", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-restore-"));
  const livePath = path.join(directory, "live.db");
  const backupPath = path.join(directory, "backup.db");
  const schema = `
    CREATE TABLE parents (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE children (
      id INTEGER PRIMARY KEY,
      parent_id INTEGER NOT NULL REFERENCES parents(id),
      value TEXT NOT NULL
    );
  `;
  const live = createDatabase(livePath, schema);
  const backup = createDatabase(backupPath, schema);

  try {
    live.exec(`
      INSERT INTO parents VALUES (2, 'old');
      INSERT INTO children VALUES (2, 2, 'old child');
    `);
    backup.exec(`
      INSERT INTO parents VALUES (1, 'restored');
      INSERT INTO children VALUES (1, 1, 'restored child');
    `);

    restoreDatabaseFromBackup(live, backupPath, BetterSqlite3);

    assert.deepEqual(live.prepare("SELECT * FROM parents").all(), [
      { id: 1, name: "restored" },
    ]);
    assert.deepEqual(live.prepare("SELECT * FROM children").all(), [
      { id: 1, parent_id: 1, value: "restored child" },
    ]);
    assert.equal(live.pragma("foreign_key_check").length, 0);
  } finally {
    live.close();
    backup.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("SQLite restore rejects incompatible schemas without changing live data", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-restore-"));
  const livePath = path.join(directory, "live.db");
  const backupPath = path.join(directory, "backup.db");
  const live = createDatabase(livePath, "CREATE TABLE records (id INTEGER PRIMARY KEY, name TEXT);");
  const backup = createDatabase(backupPath, "CREATE TABLE records (id INTEGER PRIMARY KEY, value TEXT);");

  try {
    live.prepare("INSERT INTO records VALUES (1, 'keep')").run();

    assert.throws(
      () => restoreDatabaseFromBackup(live, backupPath, BetterSqlite3),
      { statusCode: 400, message: "Backup database schema is incompatible with this version" },
    );
    assert.deepEqual(live.prepare("SELECT * FROM records").all(), [
      { id: 1, name: "keep" },
    ]);
  } finally {
    live.close();
    backup.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
