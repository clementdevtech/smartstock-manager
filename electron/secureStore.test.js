const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const secureStorePath = require.resolve("./secureStore");

function loadSecureStore(userDataPath, options = {}) {
  const safeStorage = {
    isEncryptionAvailable: () => options.encryptionAvailable !== false,
    encryptString(value) {
      return Buffer.from(`encrypted:${value}`, "utf8");
    },
    decryptString(value) {
      const plaintext = value.toString("utf8");
      if (!plaintext.startsWith("encrypted:")) {
        throw new Error("Invalid encrypted record.");
      }
      return plaintext.slice("encrypted:".length);
    },
  };
  const originalLoad = Module._load;
  delete require.cache[secureStorePath];
  Module._load = function (request, parent, isMain) {
    if (request === "electron") {
      return { app: { getPath: () => userDataPath }, safeStorage };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    return require("./secureStore");
  } finally {
    Module._load = originalLoad;
  }
}

function createTempDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-secure-store-"));
}

test("secure values persist encrypted across store reloads and removals are atomic", () => {
  const userDataPath = createTempDirectory();
  try {
    let secureStore = loadSecureStore(userDataPath);
    secureStore.saveMany({
      SMARTSTOCK_JWT_SECRET: "test-secret-value",
      SMARTSTOCK_PGSSL_CA: "test-ca-bundle",
    });

    const storedContents = fs.readFileSync(
      path.join(userDataPath, "secure.json"),
      "utf8",
    );
    assert.equal(storedContents.includes("test-secret-value"), false);

    secureStore = loadSecureStore(userDataPath);
    assert.equal(secureStore.load("SMARTSTOCK_JWT_SECRET"), "test-secret-value");
    secureStore.saveMany(
      { SMARTSTOCK_DATABASE_MODE: "sqlite" },
      ["SMARTSTOCK_PGSSL_CA"],
    );
    assert.deepEqual(secureStore.getAll(), {
      SMARTSTOCK_JWT_SECRET: "test-secret-value",
      SMARTSTOCK_DATABASE_MODE: "sqlite",
    });
  } finally {
    fs.rmSync(userDataPath, { recursive: true, force: true });
  }
});

test("missing configuration is distinct from unavailable OS secure storage", () => {
  const userDataPath = createTempDirectory();
  try {
    const secureStore = loadSecureStore(userDataPath);
    assert.deepEqual(secureStore.getAll(), {});
    assert.equal(secureStore.load("missing"), null);

    const unavailableStore = loadSecureStore(userDataPath, {
      encryptionAvailable: false,
    });
    assert.throws(() => unavailableStore.getAll(), /OS secure storage is unavailable/);
    assert.throws(
      () => unavailableStore.save("SMARTSTOCK_JWT_SECRET", "test-secret"),
      /OS secure storage is unavailable/,
    );
  } finally {
    fs.rmSync(userDataPath, { recursive: true, force: true });
  }
});

test("corrupt and inaccessible secure configuration fails explicitly", () => {
  const userDataPath = createTempDirectory();
  try {
    fs.writeFileSync(path.join(userDataPath, "secure.json"), "{");
    assert.throws(
      () => loadSecureStore(userDataPath).getAll(),
      /encrypted configuration file is invalid/,
    );

    fs.rmSync(path.join(userDataPath, "secure.json"));
    fs.mkdirSync(path.join(userDataPath, "secure.json"));
    assert.throws(
      () => loadSecureStore(userDataPath).getAll(),
      /encrypted configuration file is inaccessible/,
    );
  } finally {
    fs.rmSync(userDataPath, { recursive: true, force: true });
  }
});

test("inaccessible storage writes and damaged encrypted values fail explicitly", () => {
  const userDataPath = createTempDirectory();
  try {
    const secureStore = loadSecureStore(userDataPath);
    const originalWriteFileSync = fs.writeFileSync;
    fs.writeFileSync = function (filePath, ...args) {
      if (String(filePath).endsWith(".tmp")) {
        const error = new Error("Permission denied.");
        error.code = "EACCES";
        throw error;
      }
      return originalWriteFileSync.call(this, filePath, ...args);
    };
    try {
      assert.throws(
        () => secureStore.save("SMARTSTOCK_JWT_SECRET", "test-secret"),
        /Unable to persist encrypted application configuration/,
      );
    } finally {
      fs.writeFileSync = originalWriteFileSync;
    }

    fs.writeFileSync(
      path.join(userDataPath, "secure.json"),
      JSON.stringify({ SMARTSTOCK_JWT_SECRET: Buffer.from("damaged").toString("base64") }),
    );
    assert.throws(
      () => secureStore.getAll(),
      /Stored secure configuration could not be decrypted/,
    );
  } finally {
    fs.rmSync(userDataPath, { recursive: true, force: true });
  }
});

test("secure configuration recovery preserves decryptable values and backs up the old store", () => {
  const userDataPath = createTempDirectory();
  try {
    const secureStore = loadSecureStore(userDataPath);
    secureStore.saveMany({
      SMARTSTOCK_JWT_SECRET: "recoverable-secret",
      SMARTSTOCK_DATABASE_URL: "postgresql://db.example/store",
    });

    const storePath = path.join(userDataPath, "secure.json");
    const damagedStore = JSON.parse(fs.readFileSync(storePath, "utf8"));
    damagedStore.SMARTSTOCK_PGSSL_CA = Buffer.from("unreadable-value").toString("base64");
    fs.writeFileSync(storePath, JSON.stringify(damagedStore));

    const recovery = secureStore.getAllRecoverably();
    assert.deepEqual(recovery, {
      values: {
        SMARTSTOCK_JWT_SECRET: "recoverable-secret",
        SMARTSTOCK_DATABASE_URL: "postgresql://db.example/store",
      },
      failedKeys: ["SMARTSTOCK_PGSSL_CA"],
    });

    const backupPath = secureStore.replaceAll({
      ...recovery.values,
      SMARTSTOCK_DATABASE_MODE: "postgres",
    });
    assert.ok(backupPath);
    assert.deepEqual(JSON.parse(fs.readFileSync(backupPath, "utf8")), damagedStore);
    assert.deepEqual(secureStore.getAll(), {
      SMARTSTOCK_JWT_SECRET: "recoverable-secret",
      SMARTSTOCK_DATABASE_URL: "postgresql://db.example/store",
      SMARTSTOCK_DATABASE_MODE: "postgres",
    });
  } finally {
    fs.rmSync(userDataPath, { recursive: true, force: true });
  }
});
