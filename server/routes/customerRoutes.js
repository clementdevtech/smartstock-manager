const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const {
  listCustomers,
  createCustomer,
  updateCustomer,
  getCustomerHistory,
} = require("../controllers/customerController");

const router = express.Router();

router.use(protect, (req, res, next) => {
  if (!["admin", "store_manager", "employee", "user"].includes(req.user.role?.toLowerCase())) {
    return res.status(403).json({ message: "Store customer access only" });
  }
  next();
});

router.route("/")
  .get(listCustomers)
  .post(createCustomer);

router.get("/:id/history", getCustomerHistory);
router.patch("/:id", updateCustomer);

module.exports = router;
