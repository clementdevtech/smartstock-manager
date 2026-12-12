const express = require('express');
const router = express.Router();
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { protect } = require('../middleware/authMiddleware');
const requireAdmin = require('../middleware/adminMiddleware');
const {
  exportBackup,
  importBackup,
  backupDatabase,
  restoreDatabase,
} = require("../controllers/backupController");

router.post("/backup", protect, requireAdmin, backupDatabase);
router.post("/restore", protect, requireAdmin, restoreDatabase);
// Multer setup for uploading backup files
function getBackupUploadDir() {
  if (process.env.SMARTSTOCK_APP_DATA) return path.join(process.env.SMARTSTOCK_APP_DATA, "uploads");
  if (process.env.APP_DATA) return path.join(process.env.APP_DATA, "uploads");
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || os.homedir(), "SmartStockPOS", "uploads");
  }
  return path.join(os.homedir(), ".smartstock", "uploads");
}

const backupUploadDir = getBackupUploadDir();
fs.mkdirSync(backupUploadDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, backupUploadDir),
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${file.originalname.replace(/[^a-z0-9_.-]/gi, "_")}`),
  }),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(
    null,
    file.mimetype === "application/json" ||
      file.originalname.toLowerCase().endsWith(".json")
  ),
});

// Export current user data (Inventory + Sales)
router.get('/export', protect, requireAdmin, exportBackup);

// Import previously saved backup
router.post('/import', protect, requireAdmin, upload.single('backupFile'), importBackup);

module.exports = router;
