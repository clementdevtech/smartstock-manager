const express = require("express");
const router = express.Router();

const {
  financialSummary,
  topProducts,
  balanceSheet,
  cashVsCredit,
  employeeExpenseReport,
  targetProgress,
  forecast,
  profitLeaks,
  exportCSV,
  generateAutoTarget,
} = require("../controllers/reportController");

const { protect } = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/adminMiddleware");

/* ===================== REPORT ROUTES ===================== */

router.get("/financial", protect, financialSummary);
router.get("/top-products", protect, topProducts);
router.get("/balance-sheet", protect, balanceSheet);
router.get("/cash-vs-credit", protect, cashVsCredit);
router.get("/employees", protect, employeeExpenseReport);
router.get("/target-progress", protect, targetProgress);
router.get("/forecast", protect, forecast);
router.get("/profit-leaks", protect, profitLeaks);
router.get("/export/:table", protect, exportCSV);
router.post("/auto", protect, requireAdmin, generateAutoTarget);

module.exports = router;
