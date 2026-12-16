"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  createMpesaStkPush,
  createStripeCheckoutSession,
  initializePaystackTransaction,
  createPesapalOrder,
  verifyStripeWebhookSignature,
  verifyStripeWebhookCorrelation,
  verifyPaystackWebhookSignature,
  verifyPaystackWebhookCorrelation,
  verifyMpesaCallbackCorrelation,
} = require("../services/paymentProviders");

function response(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return payload;
    },
  };
}

function mockFetch(responses) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    const next = responses.shift();
    if (!next) throw new Error("Unexpected fetch call");
    return next;
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test("M-Pesa obtains a token and creates a normalized STK Push request", async () => {
  const fetchImpl = mockFetch([
    response({ access_token: "access-token" }),
    response({
      ResponseCode: "0",
      MerchantRequestID: "merchant-1",
      CheckoutRequestID: "checkout-1",
      CustomerMessage: "Request accepted",
    }),
  ]);
  const result = await createMpesaStkPush({
    config: {
      environment: "sandbox",
      consumerKey: "consumer-key",
      consumerSecret: "consumer-secret",
      shortcode: "123456",
      passkey: "pass-key",
    },
    phoneNumber: "+254 700 000 000",
    amount: 25,
    accountReference: "INV-4",
    transactionDescription: "Invoice payment",
    callbackUrl: "https://example.test/mpesa/callback",
    timestamp: "20261128120000",
    fetchImpl,
  });

  assert.deepEqual(result, {
    providerReference: "checkout-1",
    checkoutUrl: null,
    status: "pending",
    metadata: { merchantRequestId: "merchant-1", customerMessage: "Request accepted" },
  });
  assert.match(fetchImpl.calls[0].url, /^https:\/\/sandbox\.safaricom\.co\.ke\/oauth/);
  assert.match(fetchImpl.calls[1].url, /\/mpesa\/stkpush\/v1\/processrequest$/);
  assert.equal(fetchImpl.calls[1].options.headers.Authorization, "Bearer access-token");
  const stkRequest = JSON.parse(fetchImpl.calls[1].options.body);
  assert.equal(stkRequest.Amount, 25);
  assert.equal(stkRequest.PartyA, "254700000000");
  assert.equal(stkRequest.PhoneNumber, "254700000000");
});

test("M-Pesa STK Push rejects invalid customer phone numbers before calling Safaricom", async () => {
  const fetchImpl = mockFetch([]);
  await assert.rejects(
    createMpesaStkPush({
      config: {
        consumerKey: "consumer-key",
        consumerSecret: "consumer-secret",
        shortcode: "123456",
        passkey: "pass-key",
      },
      phoneNumber: "555123",
      amount: 25,
      accountReference: "SS1234567890",
      transactionDescription: "Sale payment",
      callbackUrl: "https://example.test/mpesa/callback",
      fetchImpl,
    }),
    /valid Kenyan mobile number/
  );
  assert.equal(fetchImpl.calls.length, 0);
});

test("Stripe creates a hosted Checkout Session and rejects provider errors safely", async () => {
  const fetchImpl = mockFetch([response({ id: "cs_test_1", url: "https://checkout.test/session" })]);
  const result = await createStripeCheckoutSession({
    config: { environment: "sandbox", secretKey: "sk_test_secret" },
    amount: 1800,
    currency: "usd",
    productName: "Stock order",
    successUrl: "https://example.test/success",
    cancelUrl: "https://example.test/cancel",
    clientReferenceId: "order-9",
    metadata: { orderId: "order-9" },
    fetchImpl,
  });
  assert.deepEqual(result, {
    providerReference: "cs_test_1",
    checkoutUrl: "https://checkout.test/session",
    status: "pending",
    metadata: { paymentStatus: null, clientReferenceId: null },
  });
  assert.equal(fetchImpl.calls[0].url, "https://api.stripe.com/v1/checkout/sessions");
  assert.match(fetchImpl.calls[0].options.body, /line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=1800/);

  const failingFetch = mockFetch([response({ error: { message: "contains provider details" } }, 401)]);
  await assert.rejects(
    createStripeCheckoutSession({
      config: { secretKey: "sk_secret_not_to_leak" },
      amount: 100,
      currency: "usd",
      productName: "Item",
      successUrl: "https://example.test/ok",
      cancelUrl: "https://example.test/no",
      fetchImpl: failingFetch,
    }),
    (error) => {
      assert.match(error.message, /HTTP 401/);
      assert.doesNotMatch(error.message, /secret|provider details/i);
      return true;
    },
  );
});

test("Paystack initializes a transaction and validates response payloads", async () => {
  const fetchImpl = mockFetch([
    response({
      status: true,
      data: {
        reference: "ref-22",
        authorization_url: "https://checkout.paystack.test/ref-22",
        access_code: "access-22",
      },
    }),
  ]);
  const result = await initializePaystackTransaction({
    config: { environment: "live", secretKey: "sk_live_secret" },
    amount: 3200,
    currency: "kes",
    email: "buyer@example.test",
    reference: "ref-22",
    callbackUrl: "https://example.test/paystack/callback",
    metadata: { orderId: "order-22" },
    fetchImpl,
  });
  assert.deepEqual(result, {
    providerReference: "ref-22",
    checkoutUrl: "https://checkout.paystack.test/ref-22",
    status: "pending",
    metadata: { accessCode: "access-22" },
  });
  assert.equal(fetchImpl.calls[0].url, "https://api.paystack.co/transaction/initialize");
  assert.equal(JSON.parse(fetchImpl.calls[0].options.body).currency, "KES");

  await assert.rejects(
    initializePaystackTransaction({
      config: { secretKey: "secret" },
      amount: 3200,
      currency: "KES",
      email: "buyer@example.test",
      fetchImpl: mockFetch([response({ status: false, message: "declined" })]),
    }),
    /initialization was not accepted/,
  );
});

test("Pesapal requests an API 3 token before submitting an order", async () => {
  const fetchImpl = mockFetch([
    response({ token: "pesapal-access-token" }),
    response({
      order_tracking_id: "tracking-5",
      merchant_reference: "merchant-5",
      redirect_url: "https://checkout.pesapal.test/order",
    }),
  ]);
  const result = await createPesapalOrder({
    config: {
      environment: "sandbox",
      consumerKey: "pesapal-key",
      consumerSecret: "pesapal-secret",
    },
    amount: 42.5,
    currency: "KES",
    description: "Stock order",
    callbackUrl: "https://example.test/pesapal/callback",
    notificationId: "ipn-1",
    merchantReference: "merchant-5",
    billingAddress: { email_address: "buyer@example.test" },
    fetchImpl,
  });
  assert.deepEqual(result, {
    providerReference: "tracking-5",
    checkoutUrl: "https://checkout.pesapal.test/order",
    status: "pending",
    metadata: { merchantReference: "merchant-5" },
  });
  assert.equal(fetchImpl.calls[0].url, "https://cybqa.pesapal.com/pesapalv3/api/Auth/RequestToken");
  assert.match(fetchImpl.calls[1].url, /\/api\/Transactions\/SubmitOrderRequest$/);
  assert.equal(fetchImpl.calls[1].options.headers.Authorization, "Bearer pesapal-access-token");
  assert.equal(JSON.parse(fetchImpl.calls[1].options.body).amount, 42.5);
});

test("M-Pesa and Pesapal provider rejection payloads fail without exposing response details", async () => {
  await assert.rejects(
    createMpesaStkPush({
      config: {
        consumerKey: "key",
        consumerSecret: "secret",
        shortcode: "123456",
        passkey: "passkey",
      },
      phoneNumber: "254700000000",
      amount: 10,
      accountReference: "INV-1",
      transactionDescription: "Payment",
      callbackUrl: "https://example.test/callback",
      timestamp: "20261128120000",
      fetchImpl: mockFetch([
        response({ access_token: "access" }),
        response({ ResponseCode: "1", errorMessage: "sensitive provider detail" }),
      ]),
    }),
    (error) => {
      assert.match(error.message, /not accepted/);
      assert.doesNotMatch(error.message, /sensitive provider detail/);
      return true;
    },
  );

  await assert.rejects(
    createPesapalOrder({
      config: { consumerKey: "key", consumerSecret: "secret" },
      amount: 10,
      currency: "KES",
      description: "Payment",
      callbackUrl: "https://example.test/callback",
      notificationId: "ipn-1",
      fetchImpl: mockFetch([
        response({ token: "access" }),
        response({ error: "sensitive provider detail" }, 503),
      ]),
    }),
    (error) => {
      assert.match(error.message, /HTTP 503/);
      assert.doesNotMatch(error.message, /sensitive provider detail|secret/);
      return true;
    },
  );
});

test("Stripe webhook signature accepts valid signatures and rejects tampering", () => {
  const secret = "stripe-webhook-secret";
  const payload = JSON.stringify({ type: "checkout.session.completed" });
  const timestamp = 1_800_000_000;
  const signature = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");
  const header = `t=${timestamp},v1=${signature}`;

  assert.equal(
    verifyStripeWebhookSignature({ payload, signature: header, secret, now: timestamp }),
    true,
  );
  assert.equal(
    verifyStripeWebhookSignature({ payload: `${payload} `, signature: header, secret, now: timestamp }),
    false,
  );
  assert.equal(
    verifyStripeWebhookSignature({ payload, signature: header, secret, now: timestamp + 301 }),
    false,
  );
});

test("Paystack webhook signature accepts valid signatures and rejects altered payloads", () => {
  const secret = "paystack-webhook-secret";
  const payload = JSON.stringify({ event: "charge.success" });
  const signature = crypto.createHmac("sha512", secret).update(payload).digest("hex");

  assert.equal(verifyPaystackWebhookSignature({ payload, signature, secret }), true);
  assert.equal(
    verifyPaystackWebhookSignature({ payload: `${payload} `, signature, secret }),
    false,
  );
  assert.equal(verifyPaystackWebhookSignature({ payload, signature: "invalid", secret }), false);
});

test("Stripe and Paystack webhook correlation checks match payment identity and totals", () => {
  const stripeEvent = {
    data: {
      object: {
        id: "cs_123",
        client_reference_id: "order-123",
        amount_total: 2500,
        currency: "usd",
      },
    },
  };
  assert.equal(
    verifyStripeWebhookCorrelation({
      event: stripeEvent,
      expected: {
        providerReference: "cs_123",
        clientReferenceId: "order-123",
        amount: 2500,
        currency: "USD",
      },
    }),
    true,
  );
  assert.equal(
    verifyStripeWebhookCorrelation({
      event: stripeEvent,
      expected: { providerReference: "cs_other", amount: 2500, currency: "USD" },
    }),
    false,
  );

  const paystackEvent = {
    event: "charge.success",
    data: { reference: "ps_123", amount: 2500, currency: "KES" },
  };
  assert.equal(
    verifyPaystackWebhookCorrelation({
      event: paystackEvent,
      expected: { providerReference: "ps_123", amount: 2500, currency: "kes" },
    }),
    true,
  );
  assert.equal(
    verifyPaystackWebhookCorrelation({
      event: paystackEvent,
      expected: { providerReference: "ps_123", amount: 999, currency: "KES" },
    }),
    false,
  );
});

test("M-Pesa callback correlation requires token, checkout ID, amount, and KES", () => {
  const callback = {
    Body: {
      stkCallback: {
        CheckoutRequestID: "checkout-7",
        CallbackMetadata: { Item: [{ Name: "Amount", Value: 45 }] },
      },
    },
  };
  const expected = {
    callback,
    receivedToken: "unguessable-callback-token",
    expectedToken: "unguessable-callback-token",
    checkoutRequestId: "checkout-7",
    expectedAmount: 45,
    expectedCurrency: "KES",
  };
  assert.equal(verifyMpesaCallbackCorrelation(expected), true);
  assert.equal(
    verifyMpesaCallbackCorrelation({ ...expected, receivedToken: "wrong-token" }),
    false,
  );
  assert.equal(
    verifyMpesaCallbackCorrelation({ ...expected, checkoutRequestId: "another-checkout" }),
    false,
  );
  assert.equal(verifyMpesaCallbackCorrelation({ ...expected, expectedAmount: 46 }), false);
  assert.equal(verifyMpesaCallbackCorrelation({ ...expected, expectedCurrency: "USD" }), false);
});
