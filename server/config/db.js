const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");

let pool = null;
let isPostgresConnected = false;
let retryTimer = null;

function buildPoolConfig() {
  const caPath = process.env.PGSSL === "disable"
    ? null
    : process.env.PGSSL_CA?.trim();
  let connectionString = process.env.DATABASE_URL;

  if (caPath) {
    const parsedUrl = new URL(connectionString);
    ["sslmode", "sslrootcert", "sslcert", "sslkey"].forEach((key) => {
      parsedUrl.searchParams.delete(key);
    });
    connectionString = parsedUrl.toString();
  }

  return {
    connectionString,
    connectionTimeoutMillis: 10_000,
    ssl: process.env.PGSSL === "disable"
      ? false
      : {
          rejectUnauthorized: caPath
            ? true
            : process.env.PGSSL_REJECT_UNAUTHORIZED !== "false",
          ...(caPath ? { ca: fs.readFileSync(path.resolve(caPath), "utf8") } : {}),
        },
  };
}

/* =====================================================
   🔌 CONNECT TO SUPABASE POSTGRES
===================================================== */
async function connectDB() {
  if (!process.env.DATABASE_URL) {
    console.warn("DATABASE_URL is not set; using local SQLite only");
    return;
  }
  if (pool && isPostgresConnected) return;

  if (pool) {
    const stalePool = pool;
    pool = null;
    await stalePool.end().catch((error) => {
      console.warn("⚠️ Previous PostgreSQL pool did not close cleanly:", error.message);
    });
  }

  const connectionPool = new Pool(buildPoolConfig());
  pool = connectionPool;
  let client;
  try {
    client = await connectionPool.connect();
    await client.query("SELECT 1");
    client.release();
    client = null;

    isPostgresConnected = true;
    console.log("✅ Supabase PostgreSQL connected");
    logConnectionInfo(connectionPool);
    setupDisconnectHandler(connectionPool);
  } catch (error) {
    isPostgresConnected = false;
    if (client) client.release(error);
    if (pool === connectionPool) pool = null;
    await connectionPool.end().catch((closeError) => {
      console.warn("⚠️ Failed PostgreSQL pool cleanup:", closeError.message);
    });
    console.error("❌ Supabase PostgreSQL connection failed:", error.message);
    console.log("⚠️ Running in OFFLINE MODE (SQLite only)");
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
    console.log("🔄 Retrying Supabase PostgreSQL connection...");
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
    console.warn("⚠️ PostgreSQL disconnected:", err.message);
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
  if (currentPool) await currentPool.end();
}

/* =====================================================
   🧠 STATUS EXPORT (USED BY /api/health)
===================================================== */
function dbStatus() {
  return {
    configured: Boolean(process.env.DATABASE_URL?.trim()),
    connected: isPostgresConnected,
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
