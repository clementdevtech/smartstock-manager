const express = require("express");
const {
  createAdmin,
  createProductKey,
  listProductKeys,
  getPlatformStatus,
} = require("../controllers/superAdminController");
const {
  getPlatformIntegrations,
  savePlatformIntegration,
  getStoreDatabaseConfigs,
  getAdminDatabaseConfigs,
  saveTenantDatabase,
  deleteTenantDatabase,
} = require("../controllers/integrationController");
const {
  getAdminDatabaseConfig,
  saveAdminDatabaseConfig,
  deleteAdminDatabaseConfig,
} = require("../controllers/adminDatabaseController");
const { protect } = require("../middleware/authMiddleware");
const { requireSuperAdmin } = require("../middleware/superAdminMiddleware");
const {
  getAdminExperience,
  updateExperience,
  uploadExperienceMedia,
  deleteExperienceMedia,
} = require("../controllers/authExperienceController");
const multer = require("multer");

const router = express.Router();
const experienceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "video/mp4",
      "video/webm",
    ];
    callback(null, allowedTypes.includes(file.mimetype));
  },
});

router.use(protect, requireSuperAdmin);
router.get("/auth-experience", getAdminExperience);
router.put("/auth-experience", updateExperience);
router.post("/auth-experience/media", experienceUpload.single("file"), uploadExperienceMedia);
router.delete("/auth-experience/media", deleteExperienceMedia);
router.post("/product-keys", createProductKey);
router.get("/product-keys", listProductKeys);
router.post("/admins", createAdmin);
router.get("/platform-status", getPlatformStatus);
router.get("/integrations", getPlatformIntegrations);
router.put("/integrations/:provider", savePlatformIntegration);
router.get("/store-databases", getStoreDatabaseConfigs);
router.get("/admin-databases", getAdminDatabaseConfigs);
router.get("/admins/:adminId/database", getAdminDatabaseConfig);
router.put("/admins/:adminId/database", saveAdminDatabaseConfig);
router.delete("/admins/:adminId/database", deleteAdminDatabaseConfig);
router.put("/stores/:storeId/database", saveTenantDatabase);
router.delete("/stores/:storeId/database", deleteTenantDatabase);

module.exports = router;
