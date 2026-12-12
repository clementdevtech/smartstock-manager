const { app, safeStorage } = require("electron");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const storeFile = path.join(app.getPath("userData"), "secure.json");

function readStore() {
  let contents;
  try {
    contents = fs.readFileSync(storeFile, "utf-8");
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw new Error("The encrypted configuration file is inaccessible.");
  }

  try {
    const data = JSON.parse(contents);
    if (!data || Array.isArray(data) || typeof data !== "object") {
      throw new Error("Invalid secure store shape.");
    }
    return data;
  } catch {
    throw new Error("The encrypted configuration file is invalid.");
  }
}

function writeStore(data) {
  try {
    fs.mkdirSync(path.dirname(storeFile), { recursive: true });
  } catch {
    throw new Error("Secure application storage is inaccessible.");
  }

  const temporaryFile = `${storeFile}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporaryFile, JSON.stringify(data), {
      encoding: "utf-8",
      flag: "wx",
      mode: 0o600,
    });
    fs.renameSync(temporaryFile, storeFile);
  } catch (error) {
    try {
      fs.rmSync(temporaryFile, { force: true });
    } catch {
      // Preserve the original storage error.
    }
    throw new Error("Unable to persist encrypted application configuration.", {
      cause: error,
    });
  }
}

function encrypt(value) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("OS secure storage is unavailable.");
  }
  return safeStorage.encryptString(String(value)).toString("base64");
}

function saveMany(values, removeKeys = []) {
  const data = readStore();
  for (const key of removeKeys) {
    delete data[key];
  }
  for (const [key, value] of Object.entries(values)) {
    data[key] = encrypt(value);
  }
  writeStore(data);
}

function save(key, value) {
  saveMany({ [key]: value });
}

function load(key) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("OS secure storage is unavailable.");
  }

  const data = readStore();
  const record = data[key];
  if (!record) return null;

  try {
    return safeStorage.decryptString(Buffer.from(record, "base64"));
  } catch {
    throw new Error("Stored secure configuration could not be decrypted.");
  }
}

function remove(key) {
  const data = readStore();
  delete data[key];
  writeStore(data);
}

function getAll() {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("OS secure storage is unavailable.");
  }

  const data = readStore();
  const values = {};

  for (const [key, encryptedValue] of Object.entries(data)) {
    try {
      values[key] = safeStorage.decryptString(Buffer.from(encryptedValue, "base64"));
    } catch {
      throw new Error("Stored secure configuration could not be decrypted.");
    }
  }

  return values;
}

module.exports = { save, saveMany, load, remove, getAll };
