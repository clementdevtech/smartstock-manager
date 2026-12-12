const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { encryptSecret, decryptSecret } = require("../utils/secretVault");

const originalKey = process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;

test("secret vault encrypts and decrypts with a fresh authenticated nonce", () => {
  process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY =
    crypto.randomBytes(32).toString("base64");
  const first = encryptSecret("sensitive-value");
  const second = encryptSecret("sensitive-value");

  assert.notEqual(first.ciphertext, second.ciphertext);
  assert.notEqual(first.iv, second.iv);
  assert.equal(decryptSecret(first), "sensitive-value");
});

test("secret vault rejects missing, malformed, and incorrect encryption keys", () => {
  delete process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;
  assert.throws(() => encryptSecret("value"), { statusCode: 503 });

  process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = Buffer.from("short").toString("base64");
  assert.throws(() => encryptSecret("value"), { statusCode: 503 });

  const encryptedWithOldKey = (() => {
    process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY =
      crypto.randomBytes(32).toString("base64");
    return encryptSecret("value");
  })();
  process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY =
    crypto.randomBytes(32).toString("base64");
  assert.throws(() => decryptSecret(encryptedWithOldKey));
});

test.after(() => {
  if (originalKey === undefined) delete process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY;
  else process.env.SMARTSTOCK_SECRET_ENCRYPTION_KEY = originalKey;
});
