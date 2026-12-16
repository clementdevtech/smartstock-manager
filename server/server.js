require("./loadEnv")();

const path = require("path");
const fs = require("fs");
const os = require("os");

const express = require("express");
const cors = require("cors");
const morgan = require("morgan");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const { connectDB, closeDB, dbStatus } = require("./config/db");
const createCorsOptions = require("./config/cors");
const requestId = require("./middleware/requestId");
const { closeStorePools } = require("./services/storeDatabase");
const syncOfflineSales = require("./sync/syncSales");
const syncCustomers = require("./sync/syncCustomers");
const syncExpenses = require("./sync/syncExpenses");
const syncEmployees = require("./sync/syncEmployees");
const syncStaffAccounts = require("./sync/syncStaffAccounts");
const syncOfflineLogos = require("./sync/syncOfflineLogos");
const { syncPendingItems } = require("./sync/syncPendingItems");
const auditActivity = require("./middleware/auditActivity");
const { purgeExpiredStaffRecords } = require("./services/staffRecoveryService");
const { purgeExpiredAdminAccounts } = require("./services/adminRecoveryService");

/* =====================================================
   🧠 MODE DETECTION
===================================================== */
const isElectron =
  process.env.ELECTRON_RUN === "true";

/* =====================================================
   🗂️ APP DATA DIR
===================================================== */
const APP_DATA =
  process.env.APP_DATA ||
  path.join(os.homedir(), ".smartstock");

if (!fs.existsSync(APP_DATA)) {
  fs.mkdirSync(APP_DATA, { recursive: true });
}

process.env.APP_DATA = APP_DATA;

/* =====================================================
   🚀 APP INIT
===================================================== */
const app = express();

/* =====================================================
   MIDDLEWARE
===================================================== */
app.use(requestId);
app.use(cors(createCorsOptions({ isElectron })));

app.use(helmet());

morgan.token("request-id", (req) => req.requestId || "-");
app.use(morgan(
  process.env.NODE_ENV === "production"
    ? ':request-id :remote-addr - :remote-user [:date[clf]] ":method :url HTTP/:http-version" :status :res[content-length] ":referrer" ":user-agent"'
    : ":request-id :method :url :status :response-time ms - :res[content-length]"
));

if (!isElectron) {
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 500,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );
}

// Payment routes parse their own bodies to preserve raw webhook payloads.
app.use("/api/payments", auditActivity);
app.use("/api/payments", require("./routes/paymentRoutes"));

app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(auditActivity);

/* =====================================================
   ROUTES
===================================================== */
app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/public/auth-experience", require("./routes/authExperienceRoutes"));
app.use("/api/users", require("./routes/userRoutes"));
app.use("/api/upload", require("./routes/upload"));
app.use("/api/items", require("./routes/inventoryRoutes"));
app.use("/api/sales", require("./routes/salesRoutes"));
app.use("/api/customer-credit", require("./routes/customerCreditRoutes"));
app.use("/api/customers", require("./routes/customerRoutes"));
app.use("/api/integrations", require("./routes/integrationRoutes"));
app.use("/api/activity", require("./routes/activityRoutes"));
app.use("/api/employees", require("./routes/employeeRoutes"));
app.use("/api/expenses", require("./routes/expenseRoutes"));
app.use("/api/reports", require("./routes/reportRoutes"));
app.use("/api/resources", require("./routes/resourceRoutes"));
app.use("/api/accounting", require("./routes/accountingRoutes"));
app.use("/api/forecast", require("./routes/forecastRoutes"));
app.use("/api/targets", require("./routes/targetRoutes"));
app.use("/api/csv", require("./routes/csvRoutes"));
app.use("/api/settings", require("./routes/settingsRoutes"));
app.use("/api/keys", require("./routes/keyRoutes"));
app.use("/api/backup", require("./routes/backupRoutes"));
app.use("/api/scanner", require("./routes/scannerRoutes"));
app.use("/api/admin", require("./routes/adminRoutes"));
app.use("/api/super-admin", require("./routes/superAdminRoutes"));

/* =====================================================
   ❤️ HEALTH CHECK
===================================================== */
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    mode: isElectron ? "desktop" : "web",
    postgres: dbStatus(),
  });
});

/* =====================================================
   ❌ GLOBAL ERROR HANDLER
===================================================== */
app.use((err, _req, res, _next) => {
  console.error("❌ Request failed:", err.stack || err);
  const statusCode = Number.isInteger(err.statusCode) &&
    err.statusCode >= 400 &&
    err.statusCode < 600
    ? err.statusCode
    : 500;
  res.status(statusCode).json({
    success: false,
    message: typeof err.publicMessage === "string"
      ? err.publicMessage
      : statusCode >= 500
      ? "Internal Server Error"
      : err.message || "Internal Server Error"
  });
});

/* =====================================================
   🚀 START SERVER (CRITICAL FIXED SECTION)
===================================================== */
const PORT = Number(process.env.PORT) || 3333;
const HOST = isElectron ? "127.0.0.1" : (process.env.SMARTSTOCK_HOST || "0.0.0.0");

let server;
let syncInterval;
let auxSyncInterval;
let staffPurgeInterval;
let shuttingDown = false;
let salesSyncPromise = null;
let auxSyncPromise = null;
let staffPurgePromise = null;

function runSalesSync() {
  if (shuttingDown || salesSyncPromise) return salesSyncPromise;
  if (!dbStatus().connected) return;
  salesSyncPromise = Promise.resolve()
    .then(() => syncOfflineSales())
    .catch((error) => {
      console.error("⚠️ Sales background sync failed:", error instanceof Error ? error.message : String(error));
    })
    .finally(() => {
      salesSyncPromise = null;
    });
  return salesSyncPromise;
}

function runAuxSync() {
  if (shuttingDown || auxSyncPromise) return auxSyncPromise;
  if (!dbStatus().connected) return;
  const workers = [
    ["offline logo", syncOfflineLogos],
    ["inventory", syncPendingItems],
    ["customer", syncCustomers],
    ["expense and supplier payment", syncExpenses],
    ["employee data", syncEmployees],
    ["employee accounts", syncStaffAccounts],
  ];
  auxSyncPromise = Promise.allSettled(
    workers.map(([, worker]) => Promise.resolve().then(() => worker()))
  ).then((results) => {
    for (let index = 0; index < results.length; index += 1) {
      const result = results[index];
      if (result.status === "rejected") {
        const message = result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
        console.error(
          `⚠️ ${workers[index][0]} background sync failed:`,
          message
        );
      }
    }
  }).finally(() => {
    auxSyncPromise = null;
  });
  return auxSyncPromise;
}

function runStaffPurge() {
  if (shuttingDown || staffPurgePromise) return staffPurgePromise;
  staffPurgePromise = Promise.resolve()
    .then(async () => {
      const [staffRecords, adminAccounts] = await Promise.all([
        purgeExpiredStaffRecords(),
        dbStatus().connected ? purgeExpiredAdminAccounts() : 0,
      ]);
      return { ...staffRecords, adminAccounts };
    })
    .then(({ staffAccounts, employeeRecords, adminAccounts }) => {
      if (staffAccounts || employeeRecords || adminAccounts) {
        console.info("Expired recovery records permanently purged", {
          staffAccounts,
          employeeRecords,
          adminAccounts,
        });
      }
    })
    .catch((error) => {
      console.error("Expired staff record purge failed:", error.message);
    })
    .finally(() => {
      staffPurgePromise = null;
    });
  return staffPurgePromise;
}

function start() {
  console.log("🧠 Mode:", isElectron ? "Electron" : "Web");
  console.log("🌐 Binding to:", HOST, PORT);

  // ✅ START SERVER FIRST (NO BLOCKING)
  server = app.listen(PORT, HOST, () => {
  console.log(`🚀 Backend running on http://${HOST}:${PORT}`);

  // ✅ ADD THIS LINE
  console.log("✅ BACKEND_READY");
});

  server.on("error", err => {
    console.error("❌ Server failed to bind:", err);
    if (!server.listening) {
      process.exitCode = 1;
      shutdown();
    }
  });

  // ✅ CONNECT DB IN BACKGROUND (NEVER BLOCK)
  setImmediate(async () => {
    if (shuttingDown) return;
    try {
      console.log("🔄 Connecting database...");
      await connectDB();
      if (!dbStatus().connected) {
        console.warn("⚠️ Background sync is waiting for Control PostgreSQL.");
        return;
      }
      console.log("✅ Control PostgreSQL connection completed");
      if (!shuttingDown) {
        void runSalesSync();
        void runAuxSync();
        void runStaffPurge();
      }
    } catch (err) {
      console.error("⚠️ DB connection failed. Running SQLite only.", err.message);
    }
  });

  auxSyncInterval = setInterval(() => void runAuxSync(), 30_000);
  syncInterval = setInterval(() => void runSalesSync(), 60_000);
  staffPurgeInterval = setInterval(() => void runStaffPurge(), 60 * 60 * 1000);
}

start();

/* =====================================================
   🛑 GRACEFUL SHUTDOWN
===================================================== */
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("🛑 Shutting down backend...");

  if (syncInterval) clearInterval(syncInterval);
  if (auxSyncInterval) clearInterval(auxSyncInterval);
  if (staffPurgeInterval) clearInterval(staffPurgeInterval);

  try {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
    await Promise.allSettled(
      [salesSyncPromise, auxSyncPromise, staffPurgePromise].filter(Boolean)
    );
    try {
      await closeStorePools();
    } finally {
      await closeDB();
    }
    console.log("✅ Backend stopped cleanly");
    process.exit(process.exitCode || 0);
  } catch (error) {
    console.error("❌ Backend shutdown failed:", error.message);
    process.exit(1);
  }
}

module.exports = app;