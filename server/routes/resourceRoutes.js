"use strict";

const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const {
  getCatalog,
  previewTemplate,
  downloadTemplate,
  getReport,
  downloadReport,
  printReport,
} = require("../controllers/resourceController");

const router = express.Router();

router.use(protect);
router.get("/catalog", getCatalog);
router.get("/templates/:id/preview", previewTemplate);
router.get("/templates/:id/download", downloadTemplate);
router.get("/reports/:id", getReport);
router.get("/reports/:id/download", downloadReport);
router.get("/reports/:id/print", printReport);

module.exports = router;
