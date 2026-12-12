const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/adminMiddleware");
const {
  getIntegrations,
  saveIntegration,
} = require("../controllers/integrationController");

const router = express.Router();

router.use(protect, requireAdmin);
router.get("/", getIntegrations);
router.put("/:provider", saveIntegration);

module.exports = router;
