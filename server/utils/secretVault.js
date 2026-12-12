const crypto = require("crypto");

const KEY_ENV = "SMARTSTOCK_SECRET_ENCRYPTION_KEY";

function getEncryptionKey() {
  const raw = process.env[KEY_ENV];
  if (!raw) {
    throw Object.assign(
      new Error(`${KEY_ENV} must be configured in the server secret manager`),
      { statusCode: 503 }
    );
  }

  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw Object.assign(
      new Error(`${KEY_ENV} must be a base64-encoded 32-byte key`),
      { statusCode: 503 }
    );
  }
  return key;
}

function encryptSecret(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(String(value), "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

function decryptSecret(record) {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(record.iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(record.authTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(record.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

module.exports = { encryptSecret, decryptSecret };
