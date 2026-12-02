const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { buildPoolConfig, dbStatus } = require("../config/db");

test("PostgreSQL TLS uses the configured CA and keeps certificate verification enabled", () => {
  const caPath = path.join(os.tmpdir(), `smartstock-ca-${process.pid}.pem`);
  const originalEnv = {
    DATABASE_URL: process.env.DATABASE_URL,
    PGSSL: process.env.PGSSL,
    PGSSL_CA: process.env.PGSSL_CA,
    PGSSL_REJECT_UNAUTHORIZED: process.env.PGSSL_REJECT_UNAUTHORIZED,
  };
  const caCertificate = "-----BEGIN CERTIFICATE-----\nexample\n-----END CERTIFICATE-----";

  try {
    fs.writeFileSync(caPath, caCertificate);
    process.env.DATABASE_URL =
      "postgresql://dbuser:secret@db.example.test:5432/postgres?sslmode=require&application_name=smartstock";
    delete process.env.PGSSL;
    process.env.PGSSL_CA = caPath;
    process.env.PGSSL_REJECT_UNAUTHORIZED = "false";

    const config = buildPoolConfig();
    const parsedUrl = new URL(config.connectionString);

    assert.equal(config.ssl.rejectUnauthorized, true);
    assert.equal(config.ssl.ca, caCertificate);
    assert.equal(parsedUrl.searchParams.has("sslmode"), false);
    assert.equal(parsedUrl.searchParams.get("application_name"), "smartstock");
    assert.equal(config.connectionTimeoutMillis, 10000);
  } finally {
    fs.rmSync(caPath, { force: true });
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
});

test("PostgreSQL health status reveals configuration state without credentials", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  try {
    delete process.env.DATABASE_URL;
    assert.deepEqual(dbStatus(), { configured: false, connected: false });

    process.env.DATABASE_URL = "postgresql://dbuser:secret@db.example.test/postgres";
    assert.deepEqual(dbStatus(), { configured: true, connected: false });
    assert.equal(JSON.stringify(dbStatus()).includes("secret"), false);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  }
});
