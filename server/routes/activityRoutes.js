const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { heartbeat, recentActivity } = require("../controllers/activityController");

const router = express.Router();

router.post("/heartbeat", protect, heartbeat);
router.get("/recent", protect, recentActivity);

module.exports = router;
