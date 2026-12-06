const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { rootCertificates } = require("node:tls");
const { buildPoolConfig, dbStatus } = require("../config/db");

const ENV_KEYS = [
  "DATABASE_URL",
  "PGSSL",
  "PGSSL_CA",
  "PGSSL_REJECT_UNAUTHORIZED",
  "ELECTRON_RUN",
  "NODE_ENV",
];

function withEnvironment(values, callback) {
  const original = Object.fromEntries(
    ENV_KEYS.map((key) => [key, process.env[key]]),
  );
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, values);

  try {
    callback();
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("PostgreSQL TLS trusts a configured CA without disabling certificate validation", () => {
  const caPath = path.join(os.tmpdir(), `smartstock-ca-${process.pid}.crt`);
  const caCertificate = rootCertificates[0];
  assert.ok(caCertificate);

  try {
    fs.writeFileSync(caPath, caCertificate);
    withEnvironment({
      DATABASE_URL:
        "postgresql://dbuser:secret@db.example.test:5432/postgres?sslmode=require&sslrootcert=ignored&application_name=smartstock",
      PGSSL_CA: caPath,
      PGSSL_REJECT_UNAUTHORIZED: "false",
    }, () => {
      const config = buildPoolConfig();
      const parsedUrl = new URL(config.connectionString);

      assert.equal(config.ssl.rejectUnauthorized, true);
      assert.ok(config.ssl.ca.includes(caCertificate));
      assert.equal(config.ssl.ca.length > 1, true);
      assert.equal(parsedUrl.searchParams.has("sslmode"), false);
      assert.equal(parsedUrl.searchParams.has("sslrootcert"), false);
      assert.equal(parsedUrl.searchParams.get("application_name"), "smartstock");
      assert.equal(config.connectionTimeoutMillis, 10000);
    });
  } finally {
    fs.rmSync(caPath, { force: true });
  }
});

test("desktop and production TLS cannot be disabled or bypass certificate verification", () => {
  withEnvironment({
    DATABASE_URL:
      "postgresql://dbuser:secret@db.example.test:5432/postgres?sslmode=disable",
    ELECTRON_RUN: "true",
    PGSSL: "disable",
  }, () => {
    assert.throws(
      () => buildPoolConfig(),
      (error) => error.code === "SMARTSTOCK_PG_TLS_CONFIG",
    );
  });

  withEnvironment({
    DATABASE_URL: "postgresql://dbuser:secret@db.example.test:5432/postgres",
    NODE_ENV: "production",
    PGSSL_REJECT_UNAUTHORIZED: "false",
  }, () => {
    assert.throws(
      () => buildPoolConfig(),
      (error) => error.code === "SMARTSTOCK_PG_TLS_CONFIG",
    );
  });

  withEnvironment({
    DATABASE_URL:
      "postgresql://dbuser:secret@db.example.test:5432/postgres?sslmode=disable",
    ELECTRON_RUN: "true",
  }, () => {
    const config = buildPoolConfig();
    assert.equal(config.ssl.rejectUnauthorized, true);
    assert.equal(new URL(config.connectionString).searchParams.has("sslmode"), false);
  });
});

test("invalid or private-key PostgreSQL CA settings fail safely", () => {
  for (const ca of [
    "not-a-certificate",
    "-----BEGIN PRIVATE KEY-----\nprivate\n-----END PRIVATE KEY-----",
  ]) {
    withEnvironment({
      DATABASE_URL: "postgresql://dbuser:secret@db.example.test:5432/postgres",
      PGSSL_CA: ca,
    }, () => {
      assert.throws(
        () => buildPoolConfig(),
        (error) => {
          assert.equal(error.code, "SMARTSTOCK_PG_TLS_CONFIG");
          assert.equal(error.message.includes("secret"), false);
          return true;
        },
      );
    });
  }
});

test("PostgreSQL health status reveals configuration state without credentials", () => {
  withEnvironment({}, () => {
    assert.deepEqual(dbStatus(), {
      configured: false,
      connected: false,
      state: "sqlite",
    });

    process.env.DATABASE_URL = "postgresql://dbuser:secret@db.example.test/postgres";
    assert.deepEqual(dbStatus(), {
      configured: true,
      connected: false,
      state: "connecting",
    });
    assert.equal(JSON.stringify(dbStatus()).includes("secret"), false);
  });
});
