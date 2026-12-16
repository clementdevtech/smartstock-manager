const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const {
  listCustomerCredit,
  createCustomerCredit,
  updateCustomerCredit,
  issueCustomerCreditItems,
  recordCustomerCreditPayment,
  listCustomerCreditEvents,
} = require("../controllers/customerCreditController");

const router = express.Router();
router.use(protect);

router.route("/")
  .get(listCustomerCredit)
  .post(createCustomerCredit);
router.get("/events", listCustomerCreditEvents);
router.patch("/:accountId", updateCustomerCredit);
router.post("/:accountId/items", issueCustomerCreditItems);
router.post("/:accountId/payments", recordCustomerCreditPayment);

module.exports = router;
