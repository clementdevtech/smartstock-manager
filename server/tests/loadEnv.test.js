const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const loadEnv = require("../loadEnv");
const isolatedEnvFile = path.join(os.tmpdir(), `smartstock-load-env-${process.pid}.env`);
fs.writeFileSync(isolatedEnvFile, "");
test.after(() => fs.rmSync(isolatedEnvFile, { force: true }));

test("rejects malformed or non-PostgreSQL connection URLs without revealing credentials", () => {
  const keys = [
    "DATABASE_URL",
    "SMARTSTOCK_DATABASE_URL",
    "JWT_SECRET",
    "SMARTSTOCK_JWT_SECRET",
    "ELECTRON_RUN",
    "NODE_ENV",
    "SMARTSTOCK_ENV_PATH",
  ];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

  try {
    process.env.DATABASE_URL = "https://db.example.test/sensitive-database";
    delete process.env.SMARTSTOCK_DATABASE_URL;
    process.env.JWT_SECRET = "test-only-signing-secret";
    delete process.env.SMARTSTOCK_JWT_SECRET;
    process.env.NODE_ENV = "test";
    delete process.env.ELECTRON_RUN;
    process.env.SMARTSTOCK_ENV_PATH = isolatedEnvFile;

    assert.throws(loadEnv, (error) => {
      assert.equal(error.message, "Invalid DATABASE_URL. Provide a valid PostgreSQL connection URL.");
      assert.equal(error.message.includes("sensitive-database"), false);
      return true;
    });
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("does not require a PostgreSQL URL for a SQLite desktop configuration", () => {
  const keys = [
    "DATABASE_URL",
    "SMARTSTOCK_DATABASE_URL",
    "JWT_SECRET",
    "SMARTSTOCK_JWT_SECRET",
    "ELECTRON_RUN",
    "NODE_ENV",
    "SMARTSTOCK_ENV_PATH",
  ];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

  try {
    delete process.env.DATABASE_URL;
    delete process.env.SMARTSTOCK_DATABASE_URL;
    process.env.JWT_SECRET = "test-only-signing-secret";
    delete process.env.SMARTSTOCK_JWT_SECRET;
    process.env.NODE_ENV = "test";
    process.env.ELECTRON_RUN = "true";
    process.env.SMARTSTOCK_ENV_PATH = isolatedEnvFile;

    assert.doesNotThrow(loadEnv);
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
