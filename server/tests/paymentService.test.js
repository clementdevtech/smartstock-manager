"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { createPaymentService } = require("../services/paymentService");
const paymentProviders = require("../services/paymentProviders");

const sale = {
  sale_id: "sale-1",
  receipt_no: "R-SALE-1",
  total: "25.00",
  amount_paid: "0.00",
  currency: "KES",
  payment_method: "stripe",
  payment_status: "pending",
  voided: false,
};

function makeBaseQuery({
  integration = true,
  platformIntegration = false,
  settlement = true,
  storeIntegrationRow = { ciphertext: "encrypted", iv: "iv", auth_tag: "tag" },
  platformIntegrationRow = { ciphertext: "platform-encrypted", iv: "platform-iv", auth_tag: "platform-tag" },
} = {}) {
  const statements = [];
  const queryFn = async (sql, params = []) => {
    statements.push({ sql, params });
    if (/^\s*(CREATE|ALTER)\s/i.test(sql)) return { rows: [] };
    if (sql.includes("SELECT sale_id, receipt_no")) return { rows: [{ ...sale }] };
    if (sql.includes("UPDATE smartstock_sales")) {
      return settlement ? { rows: [{ id: params[0], sale_id: "sale-1", status: "paid" }] } : { rows: [] };
    }
    if (sql.includes("UPDATE smartstock_payment_intents") && sql.includes("SET status = 'paid'")) {
      return settlement ? { rows: [{ id: params[0] }] } : { rows: [] };
    }
    if (sql.includes("FROM smartstock_payment_intents") && sql.includes("status = 'pending'")) {
      return { rows: [] };
    }
    if (sql.includes("FROM smartstock_store_integrations")) {
      return integration
        ? { rows: [storeIntegrationRow] }
        : { rows: [] };
    }
    if (sql.includes("FROM smartstock_platform_integrations")) {
      return platformIntegration
        ? { rows: [platformIntegrationRow] }
        : { rows: [] };
    }
    if (sql.includes("INSERT INTO smartstock_payment_intents")) return { rows: [] };
    if (sql.includes("UPDATE smartstock_payment_intents") && sql.includes("provider_reference = $2")) {
      return { rows: [{ id: params[0] }] };
    }
    if (sql.includes("FROM smartstock_payment_intents") && sql.includes("WHERE id = $1 AND provider = $2")) {
      return {
        rows: [{
          id: "intent-1",
          sale_id: "sale-1",
          admin_id: "admin-1",
          store_id: "store-1",
          provider: "stripe",
          provider_reference: "cs_123",
          expected_amount: "25.00",
          expected_amount_minor: "2500",
          currency: "KES",
          status: "pending",
        }],
      };
    }
    throw new Error(`Unexpected SQL in test: ${sql}`);
  };
  queryFn.statements = statements;
  return queryFn;
}

test("checkout loads only the current tenant integration and persists a pending intent", async () => {
  const queryFn = makeBaseQuery();
  let adapterOptions;
  const service = createPaymentService({
    queryFn,
    decryptSecretFn: () => JSON.stringify({
      secretKey: "test-secret",
      webhookSecret: "webhook-secret",
      successUrl: "https://shop.test/paid",
      cancelUrl: "https://shop.test/cancel",
    }),
    randomUUID: () => "intent-123",
    adapters: {
      ...paymentProviders,
      createStripeCheckoutSession: async (options) => {
        adapterOptions = options;
        return {
          providerReference: "cs_123",
          checkoutUrl: "https://checkout.test/cs_123",
          status: "open",
          metadata: {},
        };
      },
    },
  });

  const result = await service.createCheckout({
    user: { id: "admin-1", adminId: "admin-1", storeId: "store-1" },
    saleId: "sale-1",
    provider: "stripe",
    environment: "sandbox",
  });

  assert.equal(result.intentId, "intent-123");
  assert.equal(result.status, "pending");
  assert.equal(result.amount, 25);
  assert.equal(result.currency, "KES");
  assert.equal(adapterOptions.amount, 2500);
  assert.equal(adapterOptions.clientReferenceId, "intent-123");
  assert.deepEqual(adapterOptions.metadata, {
    paymentIntentId: "intent-123",
    saleId: "sale-1",
  });
  const integrationQuery = queryFn.statements.find(({ sql }) =>
    sql.includes("FROM smartstock_store_integrations"),
  );
  assert.deepEqual(integrationQuery.params, ["admin-1", "store-1", "stripe"]);
  const insert = queryFn.statements.find(({ sql }) =>
    sql.includes("INSERT INTO smartstock_payment_intents"),
  );
  assert.ok(queryFn.statements.some(({ sql }) =>
    sql.includes("ADD COLUMN IF NOT EXISTS provider_transaction_id"),
  ));
  assert.deepEqual(insert.params.slice(0, 5), [
    "intent-123", "sale-1", "admin-1", "store-1", "stripe",
  ]);
});

test("M-Pesa checkout uses a unique 12-character account code and exposes provider status", async () => {
  const statements = [];
  let insertedPaymentCode;
  const mpesaSale = { ...sale, payment_method: "mpesa" };
  const queryFn = async (sql, params = []) => {
    statements.push({ sql, params });
    if (/^\s*(CREATE|ALTER)/i.test(sql)) return { rows: [] };
    if (sql.includes("SELECT sale_id, receipt_no")) return { rows: [mpesaSale] };
    if (sql.includes("FROM smartstock_payment_intents") && sql.includes("status = 'pending'")) {
      return { rows: [] };
    }
    if (sql.includes("FROM smartstock_store_integrations")) {
      return { rows: [{ ciphertext: "encrypted", iv: "iv", auth_tag: "tag" }] };
    }
    if (sql.includes("INSERT INTO smartstock_payment_intents")) {
      insertedPaymentCode = params[6];
      return { rows: [] };
    }
    if (sql.includes("UPDATE smartstock_payment_intents") && sql.includes("provider_reference = $2")) {
      return { rows: [{ id: params[0] }] };
    }
    if (sql.includes("SELECT id AS intent_id") && sql.includes("payment_code")) {
      return {
        rows: [{
          intent_id: "intent-mpesa-1",
          sale_id: "sale-1",
          provider: "mpesa",
          provider_reference: "ws_CO_123",
          payment_code: insertedPaymentCode,
          expected_amount: "25.00",
          currency: "KES",
          intent_status: "pending",
          metadata: {},
        }],
      };
    }
    if (sql.includes("SELECT payment_status AS sale_status")) {
      return {
        rows: [{
          sale_status: "pending",
          sale_total: "25.00",
          sale_amount_paid: "0.00",
          sale_currency: "KES",
        }],
      };
    }
    throw new Error(`Unexpected SQL in M-Pesa payment-code test: ${sql}`);
  };
  const adapterCalls = [];
  const service = createPaymentService({
    queryFn,
    randomUUID: () => "intent-mpesa-1",
    randomBytes: (length) => Buffer.alloc(length, 0x1f),
    encryptSecretFn: (secret) => ({
      ciphertext: secret,
      iv: "iv",
      authTag: "tag",
    }),
    decryptSecretFn: () => JSON.stringify({
      consumerKey: "consumer-key",
      consumerSecret: "consumer-secret",
      shortcode: "123456",
      passkey: "passkey",
      callbackUrl: "https://shop.test/api/payments/callbacks/mpesa",
    }),
    adapters: {
      ...paymentProviders,
      createMpesaStkPush: async (options) => {
        adapterCalls.push(options);
        return {
          providerReference: "ws_CO_123",
          checkoutUrl: null,
          status: "pending",
          metadata: {},
        };
      },
    },
  });

  const checkout = await service.createCheckout({
    user: { id: "admin-1", adminId: "admin-1", storeId: "store-1" },
    saleId: "sale-1",
    provider: "mpesa",
    details: { phoneNumber: "254712345678" },
  });
  assert.match(checkout.paymentCode, /^SS[A-F0-9]{10}$/);
  assert.equal(checkout.paymentCode.length, 12);
  assert.equal(insertedPaymentCode, checkout.paymentCode);
  assert.equal(adapterCalls[0].accountReference, checkout.paymentCode);
  assert.equal(adapterCalls[0].phoneNumber, "254712345678");
  assert.ok(statements.some(({ sql }) => sql.includes("smartstock_payment_intents_payment_code_uq")));

  const status = await service.getPaymentStatus({
    user: { id: "admin-1", adminId: "admin-1", storeId: "store-1" },
    intentId: checkout.intentId,
  });
  assert.equal(status.paymentCode, checkout.paymentCode);
});

test("checkout cannot use another tenant's provider integration", async () => {
  const service = createPaymentService({
    queryFn: makeBaseQuery({ integration: false }),
    decryptSecretFn: () => {
      throw new Error("Must not attempt decrypt");
    },
  });
  await assert.rejects(
    service.createCheckout({
      user: { id: "admin-1", storeId: "store-1" },
      saleId: "sale-1",
      provider: "stripe",
    }),
    (error) => error.statusCode === 409,
  );
});

test("store provider credentials override platform credentials for checkout", async () => {
  const queryFn = makeBaseQuery({
    integration: true,
    platformIntegration: true,
    storeIntegrationRow: { ciphertext: "store-config", iv: "store-iv", auth_tag: "store-tag" },
    platformIntegrationRow: { ciphertext: "platform-config", iv: "platform-iv", auth_tag: "platform-tag" },
  });
  let adapterConfig;
  const service = createPaymentService({
    queryFn,
    decryptSecretFn: (record) => JSON.stringify({
      secretKey: record.ciphertext === "store-config" ? "store-secret" : "platform-secret",
      webhookSecret: "webhook-secret",
      successUrl: "https://shop.test/paid",
      cancelUrl: "https://shop.test/cancel",
    }),
    randomUUID: () => "intent-override",
    adapters: {
      ...paymentProviders,
      createStripeCheckoutSession: async ({ config }) => {
        adapterConfig = config;
        return {
          providerReference: "cs_override",
          checkoutUrl: "https://checkout.test/override",
          status: "open",
          metadata: {},
        };
      },
    },
  });

  await service.createCheckout({
    user: { id: "admin-1", adminId: "admin-1", storeId: "store-1" },
    saleId: "sale-1",
    provider: "stripe",
  });

  assert.equal(adapterConfig.secretKey, "store-secret");
  assert.equal(queryFn.statements.some(({ sql }) =>
    sql.includes("FROM smartstock_platform_integrations"),
  ), false);
});

test("platform credentials are the fallback for webhook verification using intent tenant", async () => {
  const queryFn = makeBaseQuery({
    integration: false,
    platformIntegration: true,
    platformIntegrationRow: {
      ciphertext: "platform-config",
      iv: "platform-iv",
      auth_tag: "platform-tag",
    },
  });
  const webhookSecret = "platform-webhook-secret";
  const service = createPaymentService({
    queryFn,
    decryptSecretFn: () => JSON.stringify({ webhookSecret }),
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_123",
        client_reference_id: "intent-1",
        amount_total: 2500,
        currency: "KES",
        payment_status: "paid",
      },
    },
  });
  const signature = `t=${timestamp},v1=${crypto
    .createHmac("sha256", webhookSecret)
    .update(`${timestamp}.${payload}`)
    .digest("hex")}`;

  const result = await service.handleStripeWebhook({ payload, signature });

  assert.equal(result.settled, true);
  const storeLookup = queryFn.statements.find(({ sql }) =>
    sql.includes("FROM smartstock_store_integrations"),
  );
  assert.deepEqual(storeLookup.params, ["admin-1", "store-1", "stripe"]);
  const platformLookup = queryFn.statements.find(({ sql }) =>
    sql.includes("FROM smartstock_platform_integrations"),
  );
  assert.deepEqual(platformLookup.params, ["stripe"]);
});

test("a store without an override uses platform credentials, never another store's override", async () => {
  const statements = [];
  const queryFn = async (sql, params = []) => {
    statements.push({ sql, params });
    if (/^\s*(CREATE|ALTER)\s/i.test(sql)) return { rows: [] };
    if (sql.includes("SELECT sale_id, receipt_no")) return { rows: [{ ...sale }] };
    if (sql.includes("FROM smartstock_payment_intents") && sql.includes("status = 'pending'")) {
      return { rows: [] };
    }
    if (sql.includes("FROM smartstock_store_integrations")) {
      if (params[0] === "admin-a" && params[1] === "store-a") {
        return { rows: [{ ciphertext: "tenant-a", iv: "iv-a", auth_tag: "tag-a" }] };
      }
      return { rows: [] };
    }
    if (sql.includes("FROM smartstock_platform_integrations")) {
      return { rows: [{ ciphertext: "platform", iv: "platform-iv", auth_tag: "platform-tag" }] };
    }
    if (sql.includes("INSERT INTO smartstock_payment_intents")) return { rows: [] };
    if (sql.includes("UPDATE smartstock_payment_intents") && sql.includes("provider_reference = $2")) {
      return { rows: [{ id: params[0] }] };
    }
    throw new Error(`Unexpected SQL in tenant isolation test: ${sql}`);
  };
  const usedSecrets = [];
  let id = 0;
  const service = createPaymentService({
    queryFn,
    decryptSecretFn: (record) => JSON.stringify({
      secretKey: record.ciphertext === "tenant-a" ? "tenant-a-secret" : "platform-secret",
      successUrl: "https://shop.test/paid",
      cancelUrl: "https://shop.test/cancel",
    }),
    randomUUID: () => `intent-${++id}`,
    adapters: {
      ...paymentProviders,
      createStripeCheckoutSession: async ({ config }) => {
        usedSecrets.push(config.secretKey);
        return {
          providerReference: `cs_${usedSecrets.length}`,
          checkoutUrl: `https://checkout.test/${usedSecrets.length}`,
          status: "open",
          metadata: {},
        };
      },
    },
  });

  await service.createCheckout({
    user: { id: "admin-a", adminId: "admin-a", storeId: "store-a" },
    saleId: "sale-a",
    provider: "stripe",
  });
  await service.createCheckout({
    user: { id: "admin-b", adminId: "admin-b", storeId: "store-b" },
    saleId: "sale-b",
    provider: "stripe",
  });

  assert.deepEqual(usedSecrets, ["tenant-a-secret", "platform-secret"]);
  const tenantLookups = statements.filter(({ sql }) =>
    sql.includes("FROM smartstock_store_integrations"),
  );
  assert.deepEqual(tenantLookups.map(({ params }) => params), [
    ["admin-a", "store-a", "stripe"],
    ["admin-b", "store-b", "stripe"],
  ]);
});

test("recent intent listing is tenant-scoped, capped, and returns only safe sale fields", async () => {
  const statements = [];
  const queryFn = async (sql, params = []) => {
    statements.push({ sql, params });
    if (/^\s*(CREATE|ALTER)\s/i.test(sql)) return { rows: [] };
    if (sql.includes("FROM smartstock_payment_intents")) {
      return {
        rows: [{
          intent_id: "intent-9",
          sale_id: "sale-9",
          provider: "terminal",
          provider_reference: "POS-REF-9",
          provider_transaction_id: null,
          checkout_url: null,
          amount: "20.00",
          status: "pending",
          created_at: "2026-11-28T10:00:00.000Z",
          updated_at: "2026-11-28T10:00:00.000Z",
        }],
      };
    }
    if (sql.includes("FROM smartstock_sales")) {
      return {
        rows: [{
          sale_id: "sale-9",
          total: "20.00",
          amount_paid: "0.00",
          currency: "KES ",
          customer_name: "Customer One",
          payment_status: "pending",
        }],
      };
    }
    throw new Error(`Unexpected SQL in listing test: ${sql}`);
  };
  const service = createPaymentService({ queryFn });
  const intents = await service.listRecentIntents({
    user: { id: "admin-1", adminId: "admin-1", storeId: "store-1" },
    limit: 500,
  });

  assert.deepEqual(intents, [{
    intentId: "intent-9",
    saleId: "sale-9",
    provider: "terminal",
    providerReference: "POS-REF-9",
    paymentCode: null,
    providerTransactionId: null,
    checkoutUrl: null,
    status: "pending",
    amount: 20,
    currency: "KES",
    saleTotal: 20,
    amountPaid: 0,
    customerName: "Customer One",
    createdAt: "2026-11-28T10:00:00.000Z",
    updatedAt: "2026-11-28T10:00:00.000Z",
  }]);
  const select = statements.find(({ sql }) => sql.includes("FROM smartstock_payment_intents"));
  assert.deepEqual(select.params, ["admin-1", "store-1", 200]);
  assert.match(select.sql, /status IN \('pending', 'processing'\)/);
  assert.match(select.sql, /provider = 'mpesa' AND status = 'failed'/);
});

test("payment status joins control-plane intents to sales in the store database", async () => {
  const controlStatements = [];
  const tenantQueries = [];
  const queryFn = async (sql, params = []) => {
    controlStatements.push({ sql, params });
    if (/^\s*(CREATE|ALTER)\s/i.test(sql)) return { rows: [] };
    if (sql.includes("FROM smartstock_payment_intents")) {
      return {
        rows: [{
          intent_id: "intent-1",
          sale_id: "sale-1",
          provider: "stripe",
          provider_reference: "checkout-1",
          provider_transaction_id: "pi_123",
          checkout_url: "https://checkout.test",
          expected_amount: "25.00",
          currency: "KES ",
          intent_status: "pending",
          metadata: {},
          created_at: "2026-11-29T10:00:00.000Z",
          updated_at: "2026-11-29T10:00:00.000Z",
        }],
      };
    }
    throw new Error(`Unexpected control-plane query: ${sql}`);
  };
  const service = createPaymentService({
    queryFn,
    tenantQueryFn: async (adminId, storeId, sql, params) => {
      tenantQueries.push({ adminId, storeId, sql, params });
      return {
        rows: [{
          sale_status: "pending",
          sale_total: "25.00",
          sale_amount_paid: "0.00",
          sale_currency: "KES",
        }],
      };
    },
  });

  const status = await service.getPaymentStatus({
    user: { id: "admin-1", adminId: "admin-1", storeId: "store-1" },
    intentId: "intent-1",
  });

  assert.equal(status.sale.paymentStatus, "pending");
  assert.equal(status.providerTransactionId, "pi_123");
  assert.equal(tenantQueries.length, 1);
  assert.equal(tenantQueries[0].adminId, "admin-1");
  assert.equal(tenantQueries[0].storeId, "store-1");
  assert.match(tenantQueries[0].sql, /FROM smartstock_sales/);
  assert.equal(controlStatements.some(({ sql }) => sql.includes("smartstock_sales")), false);
});

test("Stripe settlement requires a valid signature and exact correlation", async () => {
  const secret = "stripe-webhook-secret";
  const queryFn = makeBaseQuery();
  const service = createPaymentService({
    queryFn,
    decryptSecretFn: () => JSON.stringify({ webhookSecret: secret }),
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const event = {
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_123",
        client_reference_id: "intent-1",
        amount_total: 2500,
        currency: "kes",
        payment_status: "paid",
        payment_intent: "pi_123",
      },
    },
  };
  const payload = JSON.stringify(event);
  const signature = `t=${timestamp},v1=${crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex")}`;

  const rejected = await service.handleStripeWebhook({
    payload,
    signature: "t=1,v1=invalid",
  });
  assert.equal(rejected.accepted, false);
  assert.equal(queryFn.statements.some(({ sql }) => sql.includes("UPDATE smartstock_sales")), false);

  event.data.object.amount_total = 2499;
  const mismatchedPayload = JSON.stringify(event);
  const mismatchedSignature = `t=${timestamp},v1=${crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${mismatchedPayload}`)
    .digest("hex")}`;
  const mismatch = await service.handleStripeWebhook({
    payload: mismatchedPayload,
    signature: mismatchedSignature,
  });
  assert.equal(mismatch.accepted, false);
  assert.equal(queryFn.statements.some(({ sql }) => sql.includes("UPDATE smartstock_sales")), false);

  event.data.object.amount_total = 2500;
  const validPayload = JSON.stringify(event);
  const validSignature = `t=${timestamp},v1=${crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${validPayload}`)
    .digest("hex")}`;
  const settled = await service.handleStripeWebhook({
    payload: Buffer.from(validPayload),
    signature: validSignature,
  });
  assert.deepEqual(settled, { accepted: true, settled: true, duplicate: false });
  const settlement = queryFn.statements.find(({ sql }) => sql.includes("UPDATE smartstock_sales"));
  assert.match(settlement.sql, /total - COALESCE\(amount_paid, 0\) = \$6/);
  const intentSettlement = queryFn.statements.find(({ sql }) =>
    sql.includes("UPDATE smartstock_payment_intents") && sql.includes("SET status = 'paid'"),
  );
  assert.equal(intentSettlement.params[7], "pi_123");
});

test("payment settlement writes sales only to the matching store database", async () => {
  const secret = "stripe-webhook-secret";
  const queryFn = makeBaseQuery();
  const tenantQueries = [];
  const service = createPaymentService({
    queryFn,
    tenantQueryFn: async (adminId, storeId, sql, params) => {
      tenantQueries.push({ adminId, storeId, sql, params });
      return { rows: [{ sale_id: "sale-1" }] };
    },
    decryptSecretFn: () => JSON.stringify({ webhookSecret: secret }),
  });
  const event = {
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_123",
        client_reference_id: "intent-1",
        amount_total: 2500,
        currency: "kes",
        payment_status: "paid",
      },
    },
  };
  const payload = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = `t=${timestamp},v1=${crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex")}`;

  const result = await service.handleStripeWebhook({ payload, signature });

  assert.deepEqual(result, { accepted: true, settled: true, duplicate: false });
  assert.equal(tenantQueries.length, 1);
  assert.equal(tenantQueries[0].adminId, "admin-1");
  assert.equal(tenantQueries[0].storeId, "store-1");
  assert.match(tenantQueries[0].sql, /UPDATE smartstock_sales/);
  assert.equal(queryFn.statements.some(({ sql }) => sql.includes("smartstock_sales")), false);
  assert.ok(queryFn.statements.some(({ sql }) =>
    sql.includes("UPDATE smartstock_payment_intents") && sql.includes("SET status = 'paid'")
  ));
});

test("Paystack settlement verifies the raw-body signature and payment correlation", async () => {
  const secret = "paystack-secret";
  const queryFn = makeBaseQuery();
  queryFn.statements.length = 0;
  const baseQuery = queryFn;
  const paystackIntent = {
    id: "intent-ps",
    sale_id: "sale-1",
    admin_id: "admin-1",
    store_id: "store-1",
    provider: "paystack",
    provider_reference: "ps_123",
    expected_amount: "25.00",
    expected_amount_minor: "2500",
    currency: "KES",
    status: "pending",
  };
  const calls = [];
  const paystackQuery = async (sql, params = []) => {
    calls.push(sql);
    if (/^\s*(CREATE|ALTER)\s/i.test(sql)) return { rows: [] };
    if (sql.includes("FROM smartstock_payment_intents") && sql.includes("WHERE id = $1 AND provider = $2")) {
      return { rows: [paystackIntent] };
    }
    return baseQuery(sql, params);
  };
  paystackQuery.statements = queryFn.statements;
  const service = createPaymentService({
    queryFn: paystackQuery,
    decryptSecretFn: () => JSON.stringify({ secretKey: secret }),
  });
  const payload = JSON.stringify({
    event: "charge.success",
    data: {
      reference: "ps_123",
      amount: 2500,
      currency: "KES",
      status: "success",
      id: 987654,
      metadata: { paymentIntentId: "intent-ps" },
    },
  });
  const signature = crypto.createHmac("sha512", secret).update(payload).digest("hex");

  const rejected = await service.handlePaystackWebhook({
    payload: Buffer.from(payload),
    signature: "invalid",
  });
  assert.equal(rejected.accepted, false);
  assert.equal(calls.some((sql) => sql.includes("UPDATE smartstock_sales")), false);

  const settled = await service.handlePaystackWebhook({ payload, signature });
  assert.deepEqual(settled, { accepted: true, settled: true, duplicate: false });
  assert.equal(calls.some((sql) => sql.includes("UPDATE smartstock_sales")), true);
  const intentSettlement = queryFn.statements.find(({ sql }) =>
    sql.includes("UPDATE smartstock_payment_intents") && sql.includes("SET status = 'paid'"),
  );
  assert.equal(intentSettlement.params[7], "987654");
});

test("M-Pesa callback requires the encrypted per-intent token, checkout ID, and amount", async () => {
  const callbackToken = "a".repeat(43);
  const statements = [];
  const queryFn = async (sql, params = []) => {
    statements.push({ sql, params });
    if (/^\s*(CREATE|ALTER)\s/i.test(sql)) return { rows: [] };
    if (sql.includes("callback_token_hash = $1")) {
      return params[0] === crypto.createHash("sha256").update(callbackToken).digest("hex")
        ? {
            rows: [{
              id: "intent-mp",
              sale_id: "sale-1",
              admin_id: "admin-1",
              store_id: "store-1",
              provider: "mpesa",
              provider_reference: "checkout-7",
              expected_amount: "25.00",
              expected_amount_minor: "2500",
              currency: "KES",
              status: "pending",
              callback_token_ciphertext: "ciphertext",
              callback_token_iv: "iv",
              callback_token_auth_tag: "tag",
            }],
          }
        : { rows: [] };
    }
    if (sql.includes("UPDATE smartstock_sales")) {
      return { rows: [{ sale_id: "sale-1" }] };
    }
    if (sql.includes("UPDATE smartstock_payment_intents") && sql.includes("SET status = 'paid'")) {
      return { rows: [{ id: "intent-mp" }] };
    }
    throw new Error(`Unexpected SQL in M-Pesa test: ${sql}`);
  };
  const service = createPaymentService({
    queryFn,
    decryptSecretFn: () => callbackToken,
  });
  const callback = {
    Body: {
      stkCallback: {
        ResultCode: 0,
        CheckoutRequestID: "checkout-7",
        CallbackMetadata: { Item: [
          { Name: "Amount", Value: 25 },
          { Name: "MpesaReceiptNumber", Value: "QXT123ABC" },
        ] },
      },
    },
  };

  const rejected = await service.handleMpesaCallback({
    callback,
    token: `${callbackToken}x`,
  });
  assert.equal(rejected.accepted, false);

  const settled = await service.handleMpesaCallback({ callback, token: callbackToken });
  assert.deepEqual(settled, { accepted: true, settled: true, duplicate: false });
  const intentSettlement = statements.find(({ sql }) =>
    sql.includes("UPDATE smartstock_payment_intents") && sql.includes("SET status = 'paid'"),
  );
  assert.equal(intentSettlement.params[7], "QXT123ABC");
});

test("manual terminal payment requires reference, amount, and currency before settlement", async () => {
  const queryFn = makeBaseQuery({ settlement: false });
  const service = createPaymentService({
    queryFn,
    decryptSecretFn: () => "{}",
  });
  const terminalIntent = {
    id: "terminal-1",
    sale_id: "sale-1",
    admin_id: "admin-1",
    store_id: "store-1",
    provider: "terminal",
    provider_reference: "POS-REF-9",
    expected_amount: "25.00",
    expected_amount_minor: "2500",
    currency: "KES",
    status: "pending",
  };
  queryFn.statements.length = 0;
  const original = queryFn;
  const terminalQuery = async (sql, params = []) => {
    if (sql.includes("WHERE id = $1 AND provider = $2 AND admin_id = $3")) {
      return { rows: [terminalIntent] };
    }
    return original(sql, params);
  };
  terminalQuery.statements = queryFn.statements;
  const terminalService = createPaymentService({
    queryFn: terminalQuery,
    decryptSecretFn: () => "{}",
  });

  await assert.rejects(
    terminalService.confirmManualTerminal({
      user: { id: "manager-1", adminId: "admin-1", storeId: "store-1" },
      intentId: "terminal-1",
      reference: "POS-REF-9",
      amount: 25,
      currency: "USD",
    }),
    (error) => error.statusCode === 409,
  );
  assert.equal(queryFn.statements.some(({ sql }) => sql.includes("UPDATE smartstock_sales")), false);
});

test("manual M-Pesa reconciliation records an externally verified exact payment", async () => {
  const statements = [];
  const intent = {
    id: "mpesa-1",
    sale_id: "sale-1",
    admin_id: "admin-1",
    store_id: "store-1",
    provider: "mpesa",
    provider_reference: null,
    expected_amount: "25.00",
    expected_amount_minor: "2500",
    currency: "KES",
    status: "failed",
  };
  let anotherIntentPending = false;
  let receiptAlreadyUsed = false;
  const queryFn = async (sql, params = []) => {
    statements.push({ sql, params });
    if (/^\s*(CREATE|ALTER)\s/i.test(sql)) return { rows: [] };
    if (sql.includes("SELECT *") && sql.includes("WHERE id = $1 AND provider = $2")) {
      return { rows: [intent] };
    }
    if (sql.includes("UPPER(provider_transaction_id) = $1")) {
      return { rows: receiptAlreadyUsed ? [{ id: "other-mpesa-intent" }] : [] };
    }
    if (sql.includes("id <> $4")) {
      return { rows: anotherIntentPending ? [{ id: "another-pending-intent" }] : [] };
    }
    if (sql.includes("UPDATE smartstock_sales")) return { rows: [{ sale_id: "sale-1" }] };
    if (sql.includes("UPDATE smartstock_payment_intents") && sql.includes("SET status = 'paid'")) {
      return { rows: [{ id: "mpesa-1" }] };
    }
    if (sql.includes("id AS intent_id")) {
      return {
        rows: [{
          intent_id: "mpesa-1",
          sale_id: "sale-1",
          provider: "mpesa",
          provider_reference: null,
          provider_transaction_id: "QXT123ABC",
          expected_amount: "25.00",
          currency: "KES",
          intent_status: "paid",
          metadata: {
            manualResolution: {
              method: "manual_mpesa_reconciliation",
              source: "Till 12345",
              receiptCode: "QXT123ABC",
              recordedBy: "staff-1",
            },
          },
        }],
      };
    }
    throw new Error(`Unexpected SQL in manual M-Pesa reconciliation test: ${sql}`);
  };
  const service = createPaymentService({
    queryFn,
    tenantQueryFn: async () => ({
      rows: [{
        sale_status: "paid",
        sale_total: "25.00",
        sale_amount_paid: "25.00",
        sale_currency: "KES",
      }],
    }),
  });

  const credentials = {
    user: { id: "staff-1", adminId: "admin-1", storeId: "store-1" },
    intentId: "mpesa-1",
    receiptCode: "qxt123abc",
    amount: 25,
    paymentSource: "Till 12345",
  };
  await assert.rejects(
    service.resolveManualMpesa({ ...credentials, amount: 24 }),
    (error) => error.statusCode === 409,
  );
  assert.equal(statements.some(({ sql }) => sql.includes("UPDATE smartstock_sales")), false);

  anotherIntentPending = true;
  await assert.rejects(
    service.resolveManualMpesa(credentials),
    (error) => error.statusCode === 409,
  );
  anotherIntentPending = false;
  receiptAlreadyUsed = true;
  await assert.rejects(
    service.resolveManualMpesa(credentials),
    (error) => error.statusCode === 409,
  );
  receiptAlreadyUsed = false;

  const result = await service.resolveManualMpesa({
    ...credentials,
  });

  assert.equal(result.status, "paid");
  assert.equal(result.providerTransactionId, "QXT123ABC");
  const settlement = statements.find(({ sql }) =>
    sql.includes("UPDATE smartstock_payment_intents") && sql.includes("SET status = 'paid'"),
  );
  assert.match(settlement.sql, /status IN \('pending', 'failed'\)/);
  assert.match(settlement.sql, /provider_reference IS NOT DISTINCT FROM \$7/);
  assert.equal(settlement.params[7], "QXT123ABC");
  const resolution = JSON.parse(settlement.params[8]).manualResolution;
  assert.deepEqual({
    method: resolution.method,
    source: resolution.source,
    receiptCode: resolution.receiptCode,
    recordedBy: resolution.recordedBy,
  }, {
    method: "manual_mpesa_reconciliation",
    source: "Till 12345",
    receiptCode: "QXT123ABC",
    recordedBy: "staff-1",
  });
  assert.ok(Number.isFinite(Date.parse(resolution.recordedAt)));
});
