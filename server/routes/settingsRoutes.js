const express = require("express");
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const {
  getBusinessSettings,
  updateBusinessSettings,
  getStoreBusinessType,
  updateStoreBusinessType,
} = require("../controllers/settingsController");

router.get("/", protect, getBusinessSettings);
router.put("/business", protect, updateBusinessSettings);
router.get("/business-type", protect, getStoreBusinessType);
router.put("/business-type", protect, updateStoreBusinessType);


module.exports = router;
