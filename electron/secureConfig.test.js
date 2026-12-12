const test = require("node:test");
const assert = require("node:assert/strict");
const { rootCertificates } = require("tls");
const {
  validateDatabaseUrl,
  validatePostgresCaCertificate,
} = require("./secureConfig");

test("accepts PostgreSQL URLs without exposing their credentials", () => {
  const url = "postgresql://dbuser:sensitive-value@db.example.test:5432/smartstock";
  assert.equal(validateDatabaseUrl(url), url);
});

test("rejects malformed or non-PostgreSQL database URLs without echoing input", () => {
  for (const value of [
    "not-a-url-sensitive-value",
    "https://db.example.test/smartstock",
    "postgresql://db.example.test/",
  ]) {
    assert.throws(
      () => validateDatabaseUrl(value),
      (error) => {
        assert.match(error.message, /PostgreSQL connection URL is invalid/);
        assert.equal(error.message.includes("sensitive-value"), false);
        return true;
      },
    );
  }
});

test("accepts a valid CA bundle and rejects private keys or invalid certificates", () => {
  const certificate = rootCertificates.find((candidate) => {
    try {
      validatePostgresCaCertificate(candidate);
      return true;
    } catch {
      return false;
    }
  });

  assert.ok(certificate, "Node must expose at least one valid trusted CA certificate");
  assert.equal(validatePostgresCaCertificate(certificate).trim(), certificate.trim());
  assert.throws(
    () => validatePostgresCaCertificate("not-a-certificate"),
    /valid PostgreSQL CA certificate/,
  );
  assert.throws(
    () => validatePostgresCaCertificate(
      "-----BEGIN PRIVATE KEY-----\nprivate\n-----END PRIVATE KEY-----",
    ),
    /Private keys cannot be used/,
  );
});
