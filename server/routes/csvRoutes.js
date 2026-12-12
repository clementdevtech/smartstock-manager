const router = require("express").Router();
const { protect } = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/adminMiddleware");
const { exportCSV } = require("../controllers/csvController");

router.use(protect, requireAdmin);
router.get("/export/:type", exportCSV);

module.exports = router;
