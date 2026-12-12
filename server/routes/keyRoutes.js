const express = require("express");
const router = express.Router();
const { validateKey, assignKey } = require("../controllers/keyController");
const { protect } = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/adminMiddleware");

router.post("/validate", validateKey);
router.post("/assign", protect, requireAdmin, assignKey);

module.exports = router;