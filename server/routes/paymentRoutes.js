"use strict";

const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const {
  createCheckout,
  createTerminalIntent,
  confirmTerminalIntent,
  reconcileMpesaIntent,
  getPaymentStatus,
  listRecentIntents,
  stripeWebhook,
  paystackWebhook,
  mpesaCallback,
} = require("../controllers/paymentController");

const router = express.Router();
const requireStoreAdmin = (req, res, next) => {
  if (req.user.role?.toLowerCase() !== "admin") {
    return res.status(403).json({ message: "Store administrator access only" });
  }
  next();
};

router.post(
  "/webhooks/stripe",
  express.raw({ type: "application/json", limit: "1mb" }),
  stripeWebhook,
);
router.post(
  "/webhooks/paystack",
  express.raw({ type: "application/json", limit: "1mb" }),
  paystackWebhook,
);
router.post(
  "/callbacks/mpesa",
  express.json({ limit: "1mb", type: "application/json" }),
  mpesaCallback,
);

router.use(express.json({ limit: "1mb", type: "application/json" }));
router.use(protect);

router.post("/checkout", createCheckout);
router.post("/terminal/intents", createTerminalIntent);
router.post("/terminal/intents/:intentId/confirm", confirmTerminalIntent);
router.post("/intents/:intentId/reconcile", reconcileMpesaIntent);
router.get("/intents", listRecentIntents);
router.get("/intents/:intentId", getPaymentStatus);

module.exports = router;
