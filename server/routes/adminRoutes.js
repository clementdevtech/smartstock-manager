const express = require("express");
const router = express.Router();
const {
  createUser,
  getUsers,
  updateUserPermissions,
  resetPassword,
  deleteUser,
} = require("../controllers/adminController");
const {
  getAdminDatabaseConfig,
  saveAdminDatabaseConfig,
} = require("../controllers/adminDatabaseController");
const { protect } = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/adminMiddleware");
const { RESOURCE_PERMISSION_GROUPS, RESOURCE_ACTIONS } = require("../utils/resourcePermissions");

const requireStoreAdmin = (req, res, next) => {
  if (req.user.role?.toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Store administrator access only" });
  }
  next();
};

router.use(protect);
router.use(requireAdmin);

router.post("/users", requireStoreAdmin, createUser);
router.get("/users", requireStoreAdmin, getUsers);
router.get("/resource-permissions", requireStoreAdmin, (_req, res) => {
  res.json({ groups: RESOURCE_PERMISSION_GROUPS, actions: RESOURCE_ACTIONS });
});
router.put("/users/:id/permissions", requireStoreAdmin, updateUserPermissions);
router.delete("/users/:id", requireStoreAdmin, deleteUser);
router.post("/reset-password", requireStoreAdmin, resetPassword);
router.get("/database", requireStoreAdmin, getAdminDatabaseConfig);
router.put("/database", requireStoreAdmin, saveAdminDatabaseConfig);

module.exports = router;