"use strict";

const crypto = require("node:crypto");

const PROVIDER_BASE_URLS = Object.freeze({
  mpesa: {
    sandbox: "https://sandbox.safaricom.co.ke",
    live: "https://api.safaricom.co.ke",
  },
  stripe: {
    sandbox: "https://api.stripe.com",
    live: "https://api.stripe.com",
  },
  paystack: {
    sandbox: "https://api.paystack.co",
    live: "https://api.paystack.co",
  },
  pesapal: {
    sandbox: "https://cybqa.pesapal.com/pesapalv3",
    live: "https://pay.pesapal.com/v3",
  },
});

function getBaseUrl(provider, config = {}) {
  const environment = config.environment || "sandbox";
  if (environment !== "sandbox" && environment !== "live") {
    throw new TypeError("environment must be sandbox or live");
  }

  const configuredUrl =
    config.baseUrl ||
    (config.baseUrls && config.baseUrls[environment]) ||
    PROVIDER_BASE_URLS[provider][environment];
  if (typeof configuredUrl !== "string" || !/^https:\/\//i.test(configuredUrl)) {
    throw new TypeError("A valid HTTPS provider base URL is required");
  }
  return configuredUrl.replace(/\/+$/, "");
}

function requireValue(value, name) {
  if (value === undefined || value === null || value === "") {
    throw new TypeError(`${name} is required`);
  }
  return value;
}

function requireFetch(fetchImpl) {
  const implementation = fetchImpl || globalThis.fetch;
  if (typeof implementation !== "function") {
    throw new TypeError("A fetch implementation is required");
  }
  return implementation;
}

async function readJsonResponse(response, provider) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`${provider} returned an invalid response`);
  }
  if (!response.ok) {
    throw new Error(`${provider} request failed with HTTP ${response.status}`);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`${provider} returned an invalid response`);
  }
  return payload;
}

function normalizedResult(providerReference, checkoutUrl, status, metadata = {}) {
  return { providerReference, checkoutUrl, status, metadata };
}

function toHexBuffer(value) {
  if (typeof value !== "string" || !/^[a-f\d]+$/i.test(value) || value.length % 2 !== 0) {
    return null;
  }
  return Buffer.from(value, "hex");
}

function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftBuffer = Buffer.from(left, "utf8");
  const rightBuffer = Buffer.from(right, "utf8");
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function safeHexEqual(expected, actual) {
  const expectedBuffer = toHexBuffer(expected);
  const actualBuffer = toHexBuffer(actual);
  return Boolean(
    expectedBuffer &&
      actualBuffer &&
      expectedBuffer.length === actualBuffer.length &&
      crypto.timingSafeEqual(expectedBuffer, actualBuffer),
  );
}

function rawPayload(payload) {
  if (Buffer.isBuffer(payload)) return payload;
  if (typeof payload === "string") return Buffer.from(payload, "utf8");
  return null;
}

function formatMpesaTimestamp(date = new Date()) {
  const parts = new Map(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Nairobi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.get("year")}${parts.get("month")}${parts.get("day")}${parts.get("hour")}${parts.get("minute")}${parts.get("second")}`;
}

function normalizeMpesaPhoneNumber(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^254[17]\d{8}$/.test(digits)) return digits;
  throw new TypeError("phoneNumber must be a valid Kenyan mobile number");
}

async function createMpesaStkPush({
  config = {},
  phoneNumber,
  amount,
  accountReference,
  transactionDescription,
  callbackUrl,
  timestamp = formatMpesaTimestamp(),
  fetchImpl,
}) {
  const consumerKey = requireValue(config.consumerKey, "config.consumerKey");
  const consumerSecret = requireValue(config.consumerSecret, "config.consumerSecret");
  const shortcode = requireValue(config.shortcode, "config.shortcode");
  const passkey = requireValue(config.passkey, "config.passkey");
  const normalizedPhoneNumber = normalizeMpesaPhoneNumber(phoneNumber);
  requireValue(amount, "amount");
  if (!Number.isSafeInteger(Number(amount)) || Number(amount) <= 0) {
    throw new TypeError("amount must be a positive integer");
  }
  requireValue(accountReference, "accountReference");
  requireValue(transactionDescription, "transactionDescription");
  requireValue(callbackUrl, "callbackUrl");
  const fetch = requireFetch(fetchImpl);
  const baseUrl = getBaseUrl("mpesa", config);

  const authResponse = await fetch(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: {
      Authorization: `Basic ${Buffer.from(`${consumerKey}:${consumerSecret}`).toString("base64")}`,
    },
  });
  const authPayload = await readJsonResponse(authResponse, "M-Pesa authentication");
  const accessToken = requireValue(authPayload.access_token, "M-Pesa access token");
  const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");

  const response = await fetch(`${baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: "CustomerPayBillOnline",
      Amount: amount,
      PartyA: normalizedPhoneNumber,
      PartyB: shortcode,
      PhoneNumber: normalizedPhoneNumber,
      CallBackURL: callbackUrl,
      AccountReference: accountReference,
      TransactionDesc: transactionDescription,
    }),
  });
  const payload = await readJsonResponse(response, "M-Pesa STK Push");
  if (String(payload.ResponseCode) !== "0" || !payload.CheckoutRequestID) {
    throw new Error("M-Pesa STK Push was not accepted");
  }
  return normalizedResult(payload.CheckoutRequestID, null, "pending", {
    merchantRequestId: payload.MerchantRequestID || null,
    customerMessage: payload.CustomerMessage || null,
  });
}

async function createStripeCheckoutSession({
  config = {},
  amount,
  currency,
  productName,
  successUrl,
  cancelUrl,
  clientReferenceId,
  metadata = {},
  fetchImpl,
}) {
  const secretKey = requireValue(config.secretKey, "config.secretKey");
  requireValue(amount, "amount");
  requireValue(currency, "currency");
  requireValue(productName, "productName");
  requireValue(successUrl, "successUrl");
  requireValue(cancelUrl, "cancelUrl");
  if (!Number.isSafeInteger(Number(amount)) || Number(amount) <= 0) {
    throw new TypeError("amount must be a positive integer in the currency's minor unit");
  }
  const fetch = requireFetch(fetchImpl);
  const baseUrl = getBaseUrl("stripe", config);
  const form = new URLSearchParams({
    mode: "payment",
    success_url: successUrl,
    cancel_url: cancelUrl,
    "line_items[0][price_data][currency]": String(currency).toLowerCase(),
    "line_items[0][price_data][unit_amount]": String(Number(amount)),
    "line_items[0][price_data][product_data][name]": productName,
    "line_items[0][quantity]": "1",
  });
  if (clientReferenceId) form.set("client_reference_id", clientReferenceId);
  for (const [key, value] of Object.entries(metadata)) {
    if (value !== undefined && value !== null) form.set(`metadata[${key}]`, String(value));
  }

  const response = await fetch(`${baseUrl}/v1/checkout/sessions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });
  const payload = await readJsonResponse(response, "Stripe Checkout");
  if (!payload.id || !payload.url) throw new Error("Stripe returned an incomplete checkout session");
  return normalizedResult(payload.id, payload.url, payload.status || "pending", {
    paymentStatus: payload.payment_status || null,
    clientReferenceId: payload.client_reference_id || null,
  });
}

async function initializePaystackTransaction({
  config = {},
  amount,
  currency,
  email,
  reference,
  callbackUrl,
  metadata,
  fetchImpl,
}) {
  const secretKey = requireValue(config.secretKey, "config.secretKey");
  requireValue(amount, "amount");
  requireValue(currency, "currency");
  requireValue(email, "email");
  if (!Number.isSafeInteger(Number(amount)) || Number(amount) <= 0) {
    throw new TypeError("amount must be a positive integer in the currency's minor unit");
  }
  const fetch = requireFetch(fetchImpl);
  const body = {
    amount: Number(amount),
    currency: String(currency).toUpperCase(),
    email,
  };
  if (reference) body.reference = reference;
  if (callbackUrl) body.callback_url = callbackUrl;
  if (metadata !== undefined) body.metadata = metadata;

  const response = await fetch(`${getBaseUrl("paystack", config)}/transaction/initialize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const payload = await readJsonResponse(response, "Paystack");
  const data = payload.data;
  if (payload.status !== true || !data || !data.reference || !data.authorization_url) {
    throw new Error("Paystack transaction initialization was not accepted");
  }
  return normalizedResult(data.reference, data.authorization_url, "pending", {
    accessCode: data.access_code || null,
  });
}

async function createPesapalOrder({
  config = {},
  amount,
  currency,
  description,
  callbackUrl,
  notificationId,
  merchantReference,
  billingAddress,
  fetchImpl,
}) {
  const consumerKey = requireValue(config.consumerKey, "config.consumerKey");
  const consumerSecret = requireValue(config.consumerSecret, "config.consumerSecret");
  requireValue(amount, "amount");
  requireValue(currency, "currency");
  requireValue(description, "description");
  requireValue(callbackUrl, "callbackUrl");
  requireValue(notificationId, "notificationId");
  if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
    throw new TypeError("amount must be a positive monetary amount");
  }
  const fetch = requireFetch(fetchImpl);
  const baseUrl = getBaseUrl("pesapal", config);
  const tokenResponse = await fetch(`${baseUrl}/api/Auth/RequestToken`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ consumer_key: consumerKey, consumer_secret: consumerSecret }),
  });
  const tokenPayload = await readJsonResponse(tokenResponse, "Pesapal authentication");
  const token = requireValue(tokenPayload.token, "Pesapal access token");

  const orderBody = {
    id: merchantReference || crypto.randomUUID(),
    currency: String(currency).toUpperCase(),
    amount: Number(amount),
    description,
    callback_url: callbackUrl,
    notification_id: notificationId,
  };
  if (billingAddress) orderBody.billing_address = billingAddress;
  const orderResponse = await fetch(`${baseUrl}/api/Transactions/SubmitOrderRequest`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(orderBody),
  });
  const order = await readJsonResponse(orderResponse, "Pesapal order submission");
  if (!order.order_tracking_id || !order.redirect_url) {
    throw new Error("Pesapal returned an incomplete order response");
  }
  return normalizedResult(order.order_tracking_id, order.redirect_url, "pending", {
    merchantReference: order.merchant_reference || orderBody.id,
  });
}

function verifyStripeWebhookSignature({
  payload,
  signature,
  secret,
  toleranceSeconds = 300,
  now = Math.floor(Date.now() / 1000),
}) {
  const body = rawPayload(payload);
  if (!body || typeof secret !== "string" || !secret || typeof signature !== "string") return false;
  const parts = signature.split(",").map((part) => part.trim().split("=", 2));
  const timestampPart = parts.find(([key]) => key === "t");
  const timestamp = timestampPart && Number(timestampPart[1]);
  if (!Number.isSafeInteger(timestamp) || Math.abs(Number(now) - timestamp) > toleranceSeconds) return false;
  const signedPayload = Buffer.concat([Buffer.from(`${timestamp}.`, "utf8"), body]);
  const expected = crypto.createHmac("sha256", secret).update(signedPayload).digest("hex");
  return parts
    .filter(([key]) => key === "v1")
    .some(([, candidate]) => safeHexEqual(expected, candidate));
}

function verifyPaystackWebhookSignature({ payload, signature, secret }) {
  const body = rawPayload(payload);
  if (!body || typeof secret !== "string" || !secret || typeof signature !== "string") return false;
  const expected = crypto.createHmac("sha512", secret).update(body).digest("hex");
  return safeHexEqual(expected, signature);
}

function eventObject(event) {
  if (typeof event === "string" || Buffer.isBuffer(event)) {
    try {
      event = JSON.parse(Buffer.isBuffer(event) ? event.toString("utf8") : event);
    } catch {
      return null;
    }
  }
  return event && event.data && event.data.object ? event.data.object : null;
}

function verifyStripeWebhookCorrelation({ event, expected = {} }) {
  const object = eventObject(event);
  if (!object || !object.id) return false;
  if (expected.providerReference && object.id !== expected.providerReference) return false;
  if (
    expected.clientReferenceId !== undefined &&
    object.client_reference_id !== expected.clientReferenceId
  ) {
    return false;
  }
  if (expected.amount !== undefined && Number(object.amount_total) !== Number(expected.amount)) return false;
  if (
    expected.currency !== undefined &&
    String(object.currency || "").toLowerCase() !== String(expected.currency).toLowerCase()
  ) {
    return false;
  }
  return true;
}

function verifyPaystackWebhookCorrelation({ event, expected = {} }) {
  const data = eventObject(event) || (event && event.data);
  if (!data || !data.reference) return false;
  if (expected.providerReference && data.reference !== expected.providerReference) return false;
  if (expected.amount !== undefined && Number(data.amount) !== Number(expected.amount)) return false;
  if (
    expected.currency !== undefined &&
    String(data.currency || "").toUpperCase() !== String(expected.currency).toUpperCase()
  ) {
    return false;
  }
  return true;
}

function verifyMpesaCallbackCorrelation({
  callback,
  receivedToken,
  expectedToken,
  checkoutRequestId,
  expectedAmount,
  expectedCurrency = "KES",
}) {
  if (
    !safeEqual(receivedToken, expectedToken) ||
    !checkoutRequestId ||
    !Number.isFinite(Number(expectedAmount)) ||
    String(expectedCurrency).toUpperCase() !== "KES"
  ) {
    return false;
  }
  const stkCallback =
    callback && callback.Body && callback.Body.stkCallback
      ? callback.Body.stkCallback
      : callback && callback.stkCallback
        ? callback.stkCallback
        : null;
  if (!stkCallback || stkCallback.CheckoutRequestID !== checkoutRequestId) return false;
  const items =
    stkCallback.CallbackMetadata && Array.isArray(stkCallback.CallbackMetadata.Item)
      ? stkCallback.CallbackMetadata.Item
      : [];
  const amountItem = items.find((item) => item && item.Name === "Amount");
  const currencyItem = items.find((item) => item && item.Name === "Currency");
  const callbackCurrency = currencyItem ? currencyItem.Value : "KES";
  return (
    amountItem !== undefined &&
    Number(amountItem.Value) === Number(expectedAmount) &&
    String(callbackCurrency).toUpperCase() === String(expectedCurrency).toUpperCase()
  );
}

module.exports = {
  createMpesaStkPush,
  createStripeCheckoutSession,
  initializePaystackTransaction,
  createPesapalOrder,
  verifyStripeWebhookSignature,
  verifyStripeWebhookCorrelation,
  verifyPaystackWebhookSignature,
  verifyPaystackWebhookCorrelation,
  verifyMpesaCallbackCorrelation,
};
