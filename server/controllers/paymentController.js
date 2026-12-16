"use strict";

const { createPaymentService } = require("../services/paymentService");

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function createPaymentController(service = createPaymentService()) {
  return {
    createCheckout: asyncRoute(async (req, res) => {
      const result = await service.createCheckout({
        user: req.user,
        saleId: req.body && req.body.saleId,
        provider: req.body && req.body.provider,
        environment: (req.body && req.body.environment) || "sandbox",
        details: req.body || {},
      });
      res.status(201).json(result);
    }),

    createTerminalIntent: asyncRoute(async (req, res) => {
      const result = await service.createManualTerminalIntent({
        user: req.user,
        saleId: req.body && req.body.saleId,
        reference: req.body && req.body.reference,
      });
      res.status(201).json(result);
    }),

    confirmTerminalIntent: asyncRoute(async (req, res) => {
      const result = await service.confirmManualTerminal({
        user: req.user,
        intentId: req.params.intentId,
        reference: req.body && req.body.reference,
        amount: req.body && req.body.amount,
        currency: req.body && req.body.currency,
      });
      res.json(result);
    }),

    reconcileMpesaIntent: asyncRoute(async (req, res) => {
      const result = await service.resolveManualMpesa({
        user: req.user,
        intentId: req.params.intentId,
        receiptCode: req.body && req.body.receiptCode,
        amount: req.body && req.body.amount,
        paymentSource: req.body && req.body.paymentSource,
      });
      res.json(result);
    }),

    getPaymentStatus: asyncRoute(async (req, res) => {
      const result = await service.getPaymentStatus({
        user: req.user,
        intentId: req.params.intentId,
      });
      res.json(result);
    }),

    listRecentIntents: asyncRoute(async (req, res) => {
      const intents = await service.listRecentIntents({
        user: req.user,
        limit: req.query && req.query.limit,
      });
      res.json({ intents });
    }),

    stripeWebhook: asyncRoute(async (req, res) => {
      const result = await service.handleStripeWebhook({
        payload: req.body,
        signature: req.get("stripe-signature"),
      });
      if (!result.accepted) {
        return res.status(400).json({ received: false, message: "Webhook rejected" });
      }
      return res.json({ received: true, settled: result.settled });
    }),

    paystackWebhook: asyncRoute(async (req, res) => {
      const result = await service.handlePaystackWebhook({
        payload: req.body,
        signature: req.get("x-paystack-signature"),
      });
      if (!result.accepted) {
        return res.status(400).json({ received: false, message: "Webhook rejected" });
      }
      return res.json({ received: true, settled: result.settled });
    }),

    mpesaCallback: asyncRoute(async (req, res) => {
      const result = await service.handleMpesaCallback({
        callback: req.body,
        token: req.query && req.query.token,
      });
      if (!result.accepted) {
        return res.status(400).json({ received: false, message: "Callback rejected" });
      }
      return res.json({ received: true, settled: result.settled });
    }),
  };
}

module.exports = {
  ...createPaymentController(),
  createPaymentController,
};
