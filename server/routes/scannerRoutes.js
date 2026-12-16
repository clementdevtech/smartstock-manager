const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { syncHistory } = require("../controllers/scannerController");

const router = express.Router();

router.post("/history/sync", protect, syncHistory);

module.exports = router;
