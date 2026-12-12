const router = require("express").Router();
const { protect } = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/adminMiddleware");
const {
  createEmployee,
  getEmployees,
} = require("../controllers/employeeController");

router.use(protect, requireAdmin);
router.post("/", createEmployee);
router.get("/", getEmployees);

module.exports = router;
