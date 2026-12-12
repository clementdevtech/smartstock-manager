const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { X509Certificate } = require("node:crypto");
const { rootCertificates } = require("node:tls");
const { buildPoolConfig, dbStatus } = require("../config/db");
const testCaCertificate = rootCertificates.find((certificate) => {
  const parsed = new X509Certificate(certificate);
  const now = Date.now();
  return parsed.ca &&
    Date.parse(parsed.validFrom) <= now &&
    Date.parse(parsed.validTo) >= now;
});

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
  const caCertificate = testCaCertificate;
  const bundledCaCertificate = fs.readFileSync(
    path.resolve(__dirname, "../../prod-ca-2021.crt"),
    "utf8",
  ).trim();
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
      assert.ok(config.ssl.ca.includes(bundledCaCertificate));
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

test("PostgreSQL TLS uses the bundled production CA when no CA is configured", () => {
  withEnvironment({
    DATABASE_URL: "postgresql://dbuser:secret@db.example.test:5432/postgres",
  }, () => {
    const config = buildPoolConfig();
    const bundledCa = fs.readFileSync(
      path.resolve(__dirname, "../../prod-ca-2021.crt"),
      "utf8",
    ).trim();

    assert.equal(config.ssl.rejectUnauthorized, true);
    assert.ok(config.ssl.ca.includes(bundledCa));
  });
});

test("PostgreSQL TLS falls back to the bundled CA when the configured CA file is missing", () => {
  const missingCaPath = path.join(
    os.tmpdir(),
    `smartstock-missing-ca-${process.pid}.crt`,
  );
  const warnings = [];
  const originalWarn = console.warn;

  console.warn = (message) => warnings.push(message);
  try {
    withEnvironment({
      DATABASE_URL: "postgresql://dbuser:secret@db.example.test:5432/postgres",
      PGSSL_CA: missingCaPath,
    }, () => {
      const config = buildPoolConfig();
      const bundledCa = fs.readFileSync(
        path.resolve(__dirname, "../../prod-ca-2021.crt"),
        "utf8",
      ).trim();

      assert.equal(config.ssl.rejectUnauthorized, true);
      assert.ok(config.ssl.ca.includes(bundledCa));
    });
  } finally {
    console.warn = originalWarn;
    fs.rmSync(missingCaPath, { force: true });
  }

  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /using the bundled CA certificate/);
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
  const invalidCaPath = path.join(os.tmpdir(), `smartstock-invalid-ca-${process.pid}.crt`);
  fs.writeFileSync(invalidCaPath, "not-a-certificate");

  try {
    for (const ca of [
      invalidCaPath,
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
  } finally {
    fs.rmSync(invalidCaPath, { force: true });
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
