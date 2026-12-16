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

function getAllRecoverably() {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("OS secure storage is unavailable.");
  }

  const data = readStore();
  const values = {};
  const failedKeys = [];
  for (const [key, encryptedValue] of Object.entries(data)) {
    try {
      values[key] = safeStorage.decryptString(Buffer.from(encryptedValue, "base64"));
    } catch {
      failedKeys.push(key);
    }
  }
  return { values, failedKeys };
}

function backupStoreFile() {
  if (!fs.existsSync(storeFile)) return null;
  const backupFile = `${storeFile}.recovery-${Date.now()}-${crypto.randomBytes(8).toString("hex")}.bak`;
  try {
    fs.copyFileSync(storeFile, backupFile, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    throw new Error("Unable to preserve the existing secure configuration.", {
      cause: error,
    });
  }
  return backupFile;
}

function replaceAll(values) {
  const encrypted = {};
  for (const [key, value] of Object.entries(values)) {
    encrypted[key] = encrypt(value);
  }
  const backupFile = backupStoreFile();
  writeStore(encrypted);
  return backupFile;
}

function load(key) {
  const { values, failedKeys } = getAllRecoverably();
  if (failedKeys.includes(key)) {
    throw new Error("Stored secure configuration could not be decrypted.");
  }
  return Object.hasOwn(values, key) ? values[key] : null;
}

function getAll() {
  const { values, failedKeys } = getAllRecoverably();
  if (failedKeys.length) {
    throw new Error("Stored secure configuration could not be decrypted.");
  }
  return values;
}

function remove(key) {
  const data = readStore();
  delete data[key];
  writeStore(data);
}

module.exports = {
  save,
  saveMany,
  load,
  remove,
  getAll,
  getAllRecoverably,
  replaceAll,
};
