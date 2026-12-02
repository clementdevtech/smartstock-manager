const express = require('express');
const router = express.Router();
const multer = require('multer');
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
const upload = multer({
  dest: 'uploads/',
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
