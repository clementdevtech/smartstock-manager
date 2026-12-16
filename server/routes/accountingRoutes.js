"use strict";

const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const {
  getSetup,
  saveSetup,
  createOpeningBatch,
  saveOpeningBatch,
  submitOpeningBatch,
  approveOpeningBatch,
} = require("../controllers/accountingController");
const {
  listStockCounts,
  getStockCount,
  createStockCount,
  saveStockCount,
  submitStockCount,
  approveStockCount,
  rejectStockCount,
  cancelStockCount,
} = require("../controllers/stockCountController");

const router = express.Router();

router.use(protect);
router.get("/setup", getSetup);
router.put("/setup", saveSetup);
router.post("/opening-batches", createOpeningBatch);
router.put("/opening-batches/:batchId", saveOpeningBatch);
router.post("/opening-batches/:batchId/submit", submitOpeningBatch);
router.post("/opening-batches/:batchId/approve", approveOpeningBatch);
router.get("/stock-counts", listStockCounts);
router.post("/stock-counts", createStockCount);
router.get("/stock-counts/:sessionId", getStockCount);
router.put("/stock-counts/:sessionId", saveStockCount);
router.post("/stock-counts/:sessionId/submit", submitStockCount);
router.post("/stock-counts/:sessionId/approve", approveStockCount);
router.post("/stock-counts/:sessionId/reject", rejectStockCount);
router.post("/stock-counts/:sessionId/cancel", cancelStockCount);

module.exports = router;
