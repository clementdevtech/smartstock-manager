const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");
const { X509Certificate } = require("crypto");
const { rootCertificates } = require("tls");

let pool = null;
let isPostgresConnected = false;
let retryTimer = null;
let connectionState = process.env.DATABASE_URL?.trim() ? "connecting" : "sqlite";

function tlsConfigurationError(message) {
  const error = new Error(message);
  error.code = "SMARTSTOCK_PG_TLS_CONFIG";
  return error;
}

function readCaCertificates() {
  const configuredCaSetting = process.env.PGSSL_CA?.trim();
  const bundledCaPath = path.resolve(__dirname, "../../prod-ca-2021.crt");
  const caSetting = configuredCaSetting ||
    (fs.existsSync(bundledCaPath) ? bundledCaPath : "");
  if (!caSetting) return null;
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(caSetting)) {
    throw tlsConfigurationError("A private key cannot be used as a PostgreSQL CA certificate.");
  }

  let caBundle;
  if (caSetting.includes("-----BEGIN CERTIFICATE-----")) {
    caBundle = caSetting;
  } else {
    const caPath = path.resolve(caSetting);
    try {
      caBundle = fs.readFileSync(caPath, "utf8");
    } catch (error) {
      if (!configuredCaSetting || error.code !== "ENOENT" || caPath === bundledCaPath) {
        throw tlsConfigurationError("The configured PostgreSQL CA certificate cannot be read.");
      }

      try {
        caBundle = fs.readFileSync(bundledCaPath, "utf8");
      } catch {
        throw tlsConfigurationError("The configured PostgreSQL CA certificate cannot be read.");
      }
      console.warn("Configured PostgreSQL CA file not found; using the bundled CA certificate.");
    }
  }

  if (configuredCaSetting) {
    try {
      const bundledCaBundle = fs.readFileSync(bundledCaPath, "utf8");
      if (!caBundle.includes(bundledCaBundle.trim())) {
        caBundle = `${caBundle}\n${bundledCaBundle}`;
      }
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw tlsConfigurationError("The bundled PostgreSQL CA certificate cannot be read.");
      }
    }
  }

  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(caBundle)) {
    throw tlsConfigurationError("A private key cannot be used as a PostgreSQL CA certificate.");
  }

  const certificates = caBundle.match(
    /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
  );
  const remainder = caBundle.replace(
    /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
    "",
  ).trim();
  if (!certificates?.length || remainder) {
    throw tlsConfigurationError("The configured PostgreSQL CA certificate is invalid.");
  }

  const uniqueCertificates = [];
  const fingerprints = new Set();
  for (const certificate of certificates) {
    let parsed;
    try {
      parsed = new X509Certificate(certificate);
    } catch {
      throw tlsConfigurationError("The configured PostgreSQL CA certificate is invalid.");
    }

    const now = Date.now();
    if (
      !parsed.ca ||
      Date.parse(parsed.validFrom) > now ||
      Date.parse(parsed.validTo) < now
    ) {
      throw tlsConfigurationError("The configured PostgreSQL CA certificate is not a valid, current CA.");
    }

    if (!fingerprints.has(parsed.fingerprint256)) {
      fingerprints.add(parsed.fingerprint256);
      uniqueCertificates.push(certificate);
    }
  }

  return uniqueCertificates;
}

function buildPoolConfig() {
  const desktopOrProduction =
    process.env.ELECTRON_RUN === "true" || process.env.NODE_ENV === "production";
  const sslMode = process.env.PGSSL?.trim().toLowerCase();
  const rejectsUnauthorized =
    process.env.PGSSL_REJECT_UNAUTHORIZED?.trim().toLowerCase() !== "false";

  if (desktopOrProduction && sslMode === "disable") {
    throw tlsConfigurationError("PostgreSQL TLS cannot be disabled in desktop or production mode.");
  }
  if (desktopOrProduction && !rejectsUnauthorized) {
    throw tlsConfigurationError("PostgreSQL certificate verification cannot be disabled in desktop or production mode.");
  }

  const caCertificates = sslMode === "disable" ? null : readCaCertificates();
  const parsedUrl = new URL(process.env.DATABASE_URL);
  ["sslmode", "sslrootcert", "sslcert", "sslkey", "sslpassword"].forEach((key) => {
    parsedUrl.searchParams.delete(key);
  });

  return {
    connectionString: parsedUrl.toString(),
    connectionTimeoutMillis: 10_000,
    ssl: sslMode === "disable"
      ? false
      : {
          rejectUnauthorized: caCertificates ? true : rejectsUnauthorized,
          ...(caCertificates
            ? { ca: [...rootCertificates, ...caCertificates] }
            : {}),
        },
  };
}

/* =====================================================
   🔌 CONNECT TO CONTROL POSTGRES
===================================================== */
async function connectDB() {
  if (!process.env.DATABASE_URL) {
    connectionState = "sqlite";
    console.warn("DATABASE_URL is not set; using local SQLite only");
    return;
  }
  if (pool && isPostgresConnected) return;
  connectionState = "connecting";

  if (pool) {
    const stalePool = pool;
    pool = null;
    await stalePool.end().catch((error) => {
      console.warn("⚠️ Previous PostgreSQL pool did not close cleanly:", error.message);
    });
  }

  let connectionPool;
  let client;
  try {
    connectionPool = new Pool(buildPoolConfig());
    pool = connectionPool;
    client = await connectionPool.connect();
    await client.query("SELECT 1");
    client.release();
    client = null;

    isPostgresConnected = true;
    connectionState = "connected";
    console.log("✅ Control PostgreSQL connected");
    logConnectionInfo(connectionPool);
    setupDisconnectHandler(connectionPool);
  } catch (error) {
    isPostgresConnected = false;
    connectionState = "unavailable";
    if (client) client.release(error);
    if (pool === connectionPool) pool = null;
    if (connectionPool) {
      await connectionPool.end().catch((closeError) => {
        console.warn("⚠️ Failed PostgreSQL pool cleanup:", closeError.message);
      });
    }
    if (error.code === "SMARTSTOCK_PG_TLS_CONFIG") {
      console.error("❌ Control PostgreSQL TLS configuration failed:", error.message);
    } else {
      const { hostname, port } = new URL(process.env.DATABASE_URL);
      console.error(
        "❌ Main Control PostgreSQL connection failed:",
        `${error.code || "connection error"} (${hostname}:${port || 5432})`,
        error.message,
      );
    }
    console.log("⚠️ Control PostgreSQL is unavailable; local SQLite remains available");
    scheduleReconnect();
  }
}

/* =====================================================
   🔁 RETRY LOGIC (NON-BLOCKING)
===================================================== */
function scheduleReconnect() {
  if (retryTimer) return;

  retryTimer = setTimeout(async () => {
    retryTimer = null;
    console.log("🔄 Retrying Control PostgreSQL connection...");
    await connectDB();
  }, 15000);
}

/* =====================================================
   🧩 HELPER FUNCTIONS
===================================================== */
function logConnectionInfo(connectionPool) {
  if (!connectionPool) return;
  const { hostname, port, pathname } = new URL(process.env.DATABASE_URL);
  const database = decodeURIComponent(pathname.replace(/^\/+/, ""));
  console.log(`Connected to Postgres ${hostname}:${port || 5432}/${database}`);
}

function setupDisconnectHandler(connectionPool) {
  connectionPool.on("error", (err) => {
    if (pool !== connectionPool) return;
    isPostgresConnected = false;
    connectionState = "unavailable";
    console.warn("⚠️ Control PostgreSQL disconnected:", err.code || "connection error");
    scheduleReconnect();
  });
}

async function closeDB() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  const currentPool = pool;
  pool = null;
  isPostgresConnected = false;
  connectionState = process.env.DATABASE_URL?.trim() ? "unavailable" : "sqlite";
  if (currentPool) await currentPool.end();
}

/* =====================================================
   🧠 STATUS EXPORT (USED BY /api/health)
===================================================== */
function dbStatus() {
  const configured = Boolean(process.env.DATABASE_URL?.trim());
  return {
    configured,
    connected: isPostgresConnected,
    state: configured
      ? connectionState === "sqlite" ? "connecting" : connectionState
      : "sqlite",
  };
}

/* =====================================================
   📦 QUERY WRAPPER (SAFE & CLEAN)
===================================================== */
async function query(text, params = []) {
  if (!pool) {
    throw new Error("PostgreSQL not initialized");
  }
  return pool.query(text, params);
}

/* =====================================================
   🧰 GETTER FOR POOL (SAFELY)
===================================================== */
function getPool() {
  if (!pool) {
    throw new Error("PostgreSQL not initialized");
  }
  return pool;
}

module.exports = {
  connectDB,
  closeDB,
  dbStatus,
  query,
  getPool,
  buildPoolConfig,
  get pool() {
    return pool;
  },
};
