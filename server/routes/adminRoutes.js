const express = require("express");
const router = express.Router();
const {
  createUser,
  getUsers,
  updateUserPermissions,
  resetPassword,
} = require("../controllers/adminController");
const { protect } = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/adminMiddleware");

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
router.put("/users/:id/permissions", requireStoreAdmin, updateUserPermissions);
router.post("/reset-password", requireStoreAdmin, resetPassword);

module.exports = router;