"use strict";

const crypto = require("node:crypto");
const { decryptSecret, encryptSecret } = require("../utils/secretVault");
const defaultAdapters = require("./paymentProviders");
const defaultQuery = (...args) => require("../config/db").query(...args);
const defaultTenantQuery = (...args) => require("../services/storeDatabase").queryForStore(...args);

const SUPPORTED_PROVIDERS = new Set(["mpesa", "stripe", "paystack", "pesapal"]);

function httpError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

function tenantFromUser(user) {
  const adminId = user && (user.adminId || user.id);
  const storeId = user && user.storeId;
  if (!adminId || !storeId) {
    throw httpError("A store is required for payment operations", 400);
  }
  return { adminId: String(adminId), storeId: String(storeId) };
}

function parseCurrencyExponent(currency) {
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: String(currency).toUpperCase(),
    }).resolvedOptions().maximumFractionDigits;
  } catch {
    throw httpError("Sale has an invalid currency", 409);
  }
}

function moneyToMinor(value, currency) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw httpError("Sale has no outstanding payment amount", 409);
  }
  const factor = 10 ** parseCurrencyExponent(currency);
  const minor = Math.round(amount * factor);
  if (!Number.isSafeInteger(minor) || Math.abs(amount * factor - minor) > 1e-7) {
    throw httpError("Sale amount cannot be represented in the provider currency", 409);
  }
  return minor;
}

function roundedMoney(value, currency) {
  const exponent = parseCurrencyExponent(currency);
  const amount = Number(value);
  if (!Number.isFinite(amount)) throw httpError("A valid amount is required", 400);
  return Number(amount.toFixed(exponent));
}

function callbackUrlWithToken(callbackUrl, token) {
  let url;
  try {
    url = new URL(callbackUrl);
  } catch {
    throw httpError("The configured M-Pesa callback URL is invalid", 503);
  }
  if (url.protocol !== "https:") {
    throw httpError("The configured M-Pesa callback URL must use HTTPS", 503);
  }
  url.searchParams.set("token", token);
  return url.toString();
}

function hashCallbackToken(token) {
  return crypto.createHash("sha256").update(String(token), "utf8").digest("hex");
}

function safeJson(value) {
  try {
    return JSON.stringify(value || {});
  } catch {
    throw httpError("Invalid payment metadata", 400);
  }
}

function parseJsonObject(value) {
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("invalid object");
    }
    return parsed;
  } catch {
    throw httpError("Provider configuration is invalid", 503);
  }
}

function createPaymentService({
  queryFn = defaultQuery,
  tenantQueryFn,
  fetchImpl,
  adapters = defaultAdapters,
  decryptSecretFn = decryptSecret,
  encryptSecretFn = encryptSecret,
  randomBytes = crypto.randomBytes,
  randomUUID = crypto.randomUUID,
} = {}) {
  const queryTenant = tenantQueryFn || (queryFn === defaultQuery
    ? defaultTenantQuery
    : (_adminId, _storeId, sql, params) => queryFn(sql, params));

  async function ensureTables() {
    await queryFn(`
      CREATE TABLE IF NOT EXISTS smartstock_payment_intents (
        id UUID PRIMARY KEY,
        sale_id TEXT NOT NULL,
        admin_id TEXT NOT NULL,
        store_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_reference TEXT,
        provider_transaction_id TEXT,
        expected_amount NUMERIC NOT NULL CHECK (expected_amount > 0),
        expected_amount_minor BIGINT NOT NULL CHECK (expected_amount_minor > 0),
        currency CHAR(3) NOT NULL,
        environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'live')),
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'paid', 'failed')),
        checkout_url TEXT,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        callback_token_hash TEXT,
        callback_token_ciphertext TEXT,
        callback_token_iv TEXT,
        callback_token_auth_tag TEXT,
        created_by TEXT,
        confirmed_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        paid_at TIMESTAMPTZ
      )
    `);
    await queryFn(`
      ALTER TABLE smartstock_payment_intents
      ADD COLUMN IF NOT EXISTS provider_transaction_id TEXT
    `);
    await queryFn(`
      ALTER TABLE smartstock_payment_intents
      ADD COLUMN IF NOT EXISTS payment_code TEXT
    `);
    await queryFn(`
      CREATE UNIQUE INDEX IF NOT EXISTS smartstock_payment_intents_callback_token_uq
      ON smartstock_payment_intents (callback_token_hash)
      WHERE callback_token_hash IS NOT NULL
    `);
    await queryFn(`
      CREATE UNIQUE INDEX IF NOT EXISTS smartstock_payment_intents_provider_ref_uq
      ON smartstock_payment_intents (provider, provider_reference)
      WHERE provider_reference IS NOT NULL AND provider <> 'terminal'
    `);
    await queryFn(`
      CREATE UNIQUE INDEX IF NOT EXISTS smartstock_payment_intents_pending_sale_uq
      ON smartstock_payment_intents (admin_id, store_id, sale_id)
      WHERE status = 'pending'
    `);
    await queryFn(`
      CREATE UNIQUE INDEX IF NOT EXISTS smartstock_payment_intents_payment_code_uq
      ON smartstock_payment_intents (admin_id, store_id, payment_code)
      WHERE payment_code IS NOT NULL
    `);
  }

  async function getSale(saleId, tenant) {
    const result = await queryTenant(tenant.adminId, tenant.storeId,
      `SELECT sale_id, receipt_no, total, amount_paid, currency, payment_method,
              payment_status, voided
       FROM smartstock_sales
       WHERE sale_id = $1 AND admin_id = $2 AND store_id = $3
       LIMIT 1`,
      [String(saleId), tenant.adminId, tenant.storeId],
    );
    const sale = result.rows && result.rows[0];
    if (!sale || sale.voided) throw httpError("Sale not found for this store", 404);
    if (sale.payment_status !== "pending") {
      throw httpError("Sale is not awaiting provider payment", 409);
    }
    const total = Number(sale.total);
    const amountPaid = Number(sale.amount_paid || 0);
    const expectedAmount = roundedMoney(total - amountPaid, sale.currency);
    const expectedAmountMinor = moneyToMinor(expectedAmount, sale.currency);
    return {
      ...sale,
      total,
      amount_paid: amountPaid,
      currency: String(sale.currency).trim().toUpperCase(),
      expectedAmount,
      expectedAmountMinor,
    };
  }

  async function getProviderConfig(provider, tenant) {
    const storeResult = await queryFn(
      `SELECT ciphertext, iv, auth_tag
       FROM smartstock_store_integrations
       WHERE admin_id = $1 AND store_id = $2 AND provider = $3
       LIMIT 1`,
      [tenant.adminId, tenant.storeId, provider],
    );
    let row = storeResult.rows && storeResult.rows[0];
    if (!row) {
      const platformResult = await queryFn(
        `SELECT ciphertext, iv, auth_tag
         FROM smartstock_platform_integrations
         WHERE provider = $1
         LIMIT 1`,
        [provider],
      );
      row = platformResult.rows && platformResult.rows[0];
    }
    if (!row) throw httpError("Payment provider is not configured for this store", 409);
    try {
      const plaintext = decryptSecretFn({
        ciphertext: row.ciphertext,
        iv: row.iv,
        authTag: row.auth_tag,
      });
      return parseJsonObject(plaintext);
    } catch (error) {
      if (error && error.statusCode) throw error;
      throw httpError("Payment provider configuration could not be decrypted", 503);
    }
  }

  async function findIntent(intentId, provider, tenant) {
    const result = await queryFn(
      `SELECT *
       FROM smartstock_payment_intents
       WHERE id = $1 AND provider = $2 AND admin_id = $3 AND store_id = $4
       LIMIT 1`,
      [intentId, provider, tenant.adminId, tenant.storeId],
    );
    return result.rows && result.rows[0];
  }

  async function findPendingSaleIntent(saleId, tenant) {
    const result = await queryFn(
      `SELECT id, sale_id, provider, provider_reference, payment_code, checkout_url,
              expected_amount, currency, status, metadata
       FROM smartstock_payment_intents
       WHERE sale_id = $1 AND admin_id = $2 AND store_id = $3
         AND status = 'pending'
       LIMIT 1`,
      [String(saleId), tenant.adminId, tenant.storeId],
    );
    return result.rows && result.rows[0];
  }

  async function insertIntent({
    id,
    sale,
    tenant,
    provider,
    environment,
    createdBy,
    reference,
    paymentCode,
    callbackToken,
  }) {
    const encryptedToken = callbackToken ? encryptSecretFn(callbackToken) : null;
    try {
      await queryFn(
        `INSERT INTO smartstock_payment_intents (
           id, sale_id, admin_id, store_id, provider, provider_reference,
           payment_code, expected_amount, expected_amount_minor, currency, environment,
           status, metadata, callback_token_hash, callback_token_ciphertext,
           callback_token_iv, callback_token_auth_tag, created_by
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
           'pending', '{}'::jsonb, $12, $13, $14, $15, $16
         )`,
        [
          id,
          sale.sale_id,
          tenant.adminId,
          tenant.storeId,
          provider,
          reference || null,
          paymentCode || null,
          sale.expectedAmount,
          sale.expectedAmountMinor,
          sale.currency,
          environment,
          callbackToken ? hashCallbackToken(callbackToken) : null,
          encryptedToken && encryptedToken.ciphertext,
          encryptedToken && encryptedToken.iv,
          encryptedToken && encryptedToken.authTag,
          createdBy ? String(createdBy) : null,
        ],
      );
    } catch (error) {
      if (error && error.code === "23505") {
        if (error.constraint === "smartstock_payment_intents_payment_code_uq") {
          throw Object.assign(new Error("Generated M-Pesa payment code already exists"), {
            code: "PAYMENT_CODE_COLLISION",
          });
        }
        throw httpError("An active payment intent already exists for this sale", 409);
      }
      throw error;
    }
  }

  async function recordProviderResponse(intentId, result) {
    const updated = await queryFn(
      `UPDATE smartstock_payment_intents
       SET provider_reference = $2, checkout_url = $3, metadata = $4::jsonb,
           updated_at = NOW()
       WHERE id = $1 AND status = 'pending'
       RETURNING id`,
      [
        intentId,
        result.providerReference,
        result.checkoutUrl,
        safeJson(result.metadata),
      ],
    );
    if (!updated.rows || !updated.rows.length) {
      throw httpError("Payment intent is no longer pending", 409);
    }
  }

  async function markIntentFailed(intentId) {
    await queryFn(
      `UPDATE smartstock_payment_intents
       SET status = 'failed', updated_at = NOW()
       WHERE id = $1 AND status = 'pending'`,
      [intentId],
    );
  }

  async function createCheckout({ user, saleId, provider, environment = "sandbox", details = {} }) {
    const tenant = tenantFromUser(user);
    if (!SUPPORTED_PROVIDERS.has(provider)) {
      throw httpError("Unsupported payment provider", 400);
    }
    if (!["sandbox", "live"].includes(environment)) {
      throw httpError("Environment must be sandbox or live", 400);
    }
    if (!saleId) throw httpError("saleId is required", 400);
    await ensureTables();
    const sale = await getSale(saleId, tenant);
    if (
      ["mpesa", "stripe", "paystack", "pesapal"].includes(sale.payment_method) &&
      sale.payment_method !== provider
    ) {
      throw httpError("Selected provider does not match the sale payment method", 409);
    }
    const activeIntent = await findPendingSaleIntent(sale.sale_id, tenant);
    if (activeIntent) {
      if (
        activeIntent.provider === provider &&
        activeIntent.provider_reference &&
        (activeIntent.checkout_url || provider === "mpesa")
      ) {
        return {
          intentId: activeIntent.id,
          saleId: activeIntent.sale_id,
          provider,
          providerReference: activeIntent.provider_reference,
          paymentCode: activeIntent.payment_code || null,
          checkoutUrl: activeIntent.checkout_url,
          status: activeIntent.status,
          amount: Number(activeIntent.expected_amount),
          currency: String(activeIntent.currency).trim(),
          metadata: activeIntent.metadata || {},
        };
      }
      throw httpError("A payment intent is already active for this sale", 409);
    }

    const credentials = await getProviderConfig(provider, tenant);
    const id = randomUUID();
    const callbackToken =
      provider === "mpesa" ? randomBytes(32).toString("base64url") : null;
    const externalReference = provider === "pesapal" ? id : null;
    let paymentCode = null;
    let intentInserted = false;
    for (let attempt = 0; attempt < (provider === "mpesa" ? 3 : 1); attempt += 1) {
      if (provider === "mpesa") {
        paymentCode = `SS${randomBytes(5).toString("hex").toUpperCase()}`;
      }
      try {
        await insertIntent({
          id,
          sale,
          tenant,
          provider,
          environment,
          createdBy: user.id,
          reference: externalReference,
          paymentCode,
          callbackToken,
        });
        intentInserted = true;
        break;
      } catch (error) {
        if (error.code !== "PAYMENT_CODE_COLLISION" || attempt === 2) throw error;
      }
    }
    if (!intentInserted) throw httpError("Could not generate a unique M-Pesa payment code", 503);

    let adapterResult;
    try {
      const config = { ...credentials, environment };
      if (provider === "mpesa") {
        adapterResult = await adapters.createMpesaStkPush({
          config,
          phoneNumber: details.phoneNumber,
          amount: sale.expectedAmount,
          accountReference: paymentCode,
          transactionDescription: details.transactionDescription || "Sale payment",
          callbackUrl: callbackUrlWithToken(credentials.callbackUrl, callbackToken),
          fetchImpl,
        });
      } else if (provider === "stripe") {
        adapterResult = await adapters.createStripeCheckoutSession({
          config,
          amount: sale.expectedAmountMinor,
          currency: sale.currency,
          productName: details.productName || `Sale ${sale.receipt_no || sale.sale_id}`,
          successUrl: credentials.successUrl,
          cancelUrl: credentials.cancelUrl,
          clientReferenceId: id,
          metadata: { paymentIntentId: id, saleId: sale.sale_id },
          fetchImpl,
        });
      } else if (provider === "paystack") {
        adapterResult = await adapters.initializePaystackTransaction({
          config,
          amount: sale.expectedAmountMinor,
          currency: sale.currency,
          email: details.email,
          reference: id,
          callbackUrl: credentials.callbackUrl,
          metadata: { paymentIntentId: id, saleId: sale.sale_id },
          fetchImpl,
        });
      } else {
        adapterResult = await adapters.createPesapalOrder({
          config,
          amount: sale.expectedAmount,
          currency: sale.currency,
          description: details.description || `Sale ${sale.receipt_no || sale.sale_id}`,
          callbackUrl: credentials.callbackUrl,
          notificationId: credentials.ipnId,
          merchantReference: id,
          billingAddress: details.billingAddress,
          fetchImpl,
        });
      }
      await recordProviderResponse(id, adapterResult);
    } catch (error) {
      await markIntentFailed(id);
      if (error && error.statusCode) throw error;
      throw httpError("Payment provider request failed", 502);
    }

    return {
      intentId: id,
      saleId: sale.sale_id,
      provider,
      providerReference: adapterResult.providerReference,
      paymentCode,
      checkoutUrl: adapterResult.checkoutUrl,
      status: "pending",
      amount: sale.expectedAmount,
      currency: sale.currency,
      metadata: adapterResult.metadata,
    };
  }

  async function createManualTerminalIntent({ user, saleId, reference }) {
    const tenant = tenantFromUser(user);
    const normalizedReference = typeof reference === "string" ? reference.trim() : "";
    if (!normalizedReference || normalizedReference.length > 200) {
      throw httpError("A valid terminal transaction reference is required", 400);
    }
    await ensureTables();
    const sale = await getSale(saleId, tenant);
    if (!["terminal", "card", "other"].includes(sale.payment_method)) {
      throw httpError("This sale is not configured for terminal payment", 409);
    }
    if (await findPendingSaleIntent(sale.sale_id, tenant)) {
      throw httpError("A payment intent is already active for this sale", 409);
    }
    const id = randomUUID();
    await insertIntent({
      id,
      sale,
      tenant,
      provider: "terminal",
      environment: "live",
      createdBy: user.id,
      reference: normalizedReference,
    });
    return {
      intentId: id,
      saleId: sale.sale_id,
      provider: "terminal",
      providerReference: normalizedReference,
      checkoutUrl: null,
      status: "pending",
      amount: sale.expectedAmount,
      currency: sale.currency,
      metadata: {},
    };
  }

  async function settleIntent({
    intent,
    provider,
    providerReference,
    providerTransactionId,
    confirmedBy,
    manualResolution,
    allowFailed = false,
  }) {
    const tenant = {
      adminId: String(intent.admin_id),
      storeId: String(intent.store_id),
    };
    const saleUpdate = await queryTenant(tenant.adminId, tenant.storeId,
      `UPDATE smartstock_sales
       SET payment_status = 'paid', amount_paid = total, payment_intent_id = $4
       WHERE sale_id = $1 AND admin_id = $2 AND store_id = $3
         AND payment_status = 'pending'
         AND COALESCE(voided, FALSE) = FALSE
         AND UPPER(BTRIM(currency::text)) = UPPER(BTRIM($5::text))
         AND total - COALESCE(amount_paid, 0) = $6
       RETURNING sale_id`,
      [
        intent.sale_id,
        tenant.adminId,
        tenant.storeId,
        intent.id,
        intent.currency,
        intent.expected_amount,
      ],
    );
    if (!saleUpdate.rows || !saleUpdate.rows.length) {
      const alreadySettled = await queryTenant(tenant.adminId, tenant.storeId,
        `SELECT sale_id
         FROM smartstock_sales
         WHERE sale_id = $1 AND admin_id = $2 AND store_id = $3
           AND payment_status = 'paid' AND amount_paid = total
           AND payment_intent_id = $4 AND COALESCE(voided, FALSE) = FALSE`,
        [intent.sale_id, tenant.adminId, tenant.storeId, intent.id],
      );
      if (!alreadySettled.rows || !alreadySettled.rows.length) return false;
    }

    const intentUpdate = await queryFn(
      `UPDATE smartstock_payment_intents
       SET status = 'paid',
           provider_transaction_id = COALESCE($8, provider_transaction_id),
           confirmed_by = COALESCE($6, confirmed_by),
           metadata = CASE WHEN $9::jsonb IS NULL THEN metadata
                           ELSE COALESCE(metadata, '{}'::jsonb) || $9::jsonb END,
           paid_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND sale_id = $2 AND admin_id = $3 AND store_id = $4
         AND provider = $5 AND provider_reference IS NOT DISTINCT FROM $7
         AND ${allowFailed ? "status IN ('pending', 'failed')" : "status = 'pending'"}
       RETURNING id`,
      [
        intent.id,
        intent.sale_id,
        tenant.adminId,
        tenant.storeId,
        provider,
        confirmedBy ? String(confirmedBy) : null,
        providerReference,
        providerTransactionId || null,
        manualResolution ? JSON.stringify({ manualResolution }) : null,
      ],
    );
    return Boolean(intentUpdate.rows && intentUpdate.rows.length);
  }

  async function getPaymentStatus({ user, intentId }) {
    const tenant = tenantFromUser(user);
    await ensureTables();
    const result = await queryFn(
      `SELECT id AS intent_id, sale_id, provider, provider_reference, payment_code,
              provider_transaction_id,
              checkout_url, expected_amount, currency, status AS intent_status,
              metadata, created_at, updated_at
       FROM smartstock_payment_intents
       WHERE id = $1 AND admin_id = $2 AND store_id = $3
       LIMIT 1`,
      [intentId, tenant.adminId, tenant.storeId],
    );
    const intent = result.rows && result.rows[0];
    if (!intent) throw httpError("Payment intent not found for this store", 404);
    const saleResult = await queryTenant(tenant.adminId, tenant.storeId,
      `SELECT payment_status AS sale_status, total AS sale_total,
              amount_paid AS sale_amount_paid, currency AS sale_currency
       FROM smartstock_sales
       WHERE sale_id = $1 AND admin_id = $2 AND store_id = $3
       LIMIT 1`,
      [intent.sale_id, tenant.adminId, tenant.storeId],
    );
    const sale = saleResult.rows && saleResult.rows[0];
    if (!sale) throw httpError("Payment intent not found for this store", 404);
    return {
      intentId: intent.intent_id,
      saleId: intent.sale_id,
      provider: intent.provider,
      providerReference: intent.provider_reference,
      paymentCode: intent.payment_code || null,
      providerTransactionId: intent.provider_transaction_id || null,
      checkoutUrl: intent.checkout_url,
      status: intent.intent_status,
      amount: Number(intent.expected_amount),
      currency: String(intent.currency).trim(),
      metadata: intent.metadata || {},
      sale: {
        paymentStatus: sale.sale_status,
        total: Number(sale.sale_total),
        amountPaid: Number(sale.sale_amount_paid),
        currency: String(sale.sale_currency).trim(),
      },
      createdAt: intent.created_at,
      updatedAt: intent.updated_at,
    };
  }

  async function listRecentIntents({ user, limit = 200 }) {
    const tenant = tenantFromUser(user);
    await ensureTables();
    const requestedLimit = Number.parseInt(limit, 10);
    const safeLimit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 200)
      : 200;
    const result = await queryFn(
      `SELECT id AS intent_id, sale_id, provider, provider_reference, payment_code,
              provider_transaction_id,
              checkout_url, expected_amount AS amount,
              status, created_at, updated_at
       FROM smartstock_payment_intents
       WHERE admin_id = $1 AND store_id = $2
         AND (
           status IN ('pending', 'processing')
           OR (provider = 'mpesa' AND status = 'failed')
         )
       ORDER BY created_at DESC
       LIMIT $3`,
      [tenant.adminId, tenant.storeId, safeLimit],
    );
    const intents = result.rows || [];
    if (!intents.length) return [];
    const salesResult = await queryTenant(tenant.adminId, tenant.storeId,
      `SELECT sale_id, total, amount_paid, currency, customer_name, payment_status
       FROM smartstock_sales
       WHERE sale_id = ANY($1) AND admin_id = $2 AND store_id = $3
         AND COALESCE(voided, FALSE) = FALSE`,
      [intents.map((intent) => intent.sale_id), tenant.adminId, tenant.storeId],
    );
    const salesById = new Map((salesResult.rows || []).map((sale) => [sale.sale_id, sale]));
    return intents.flatMap((intent) => {
      const sale = salesById.get(intent.sale_id);
      if (!sale || sale.payment_status !== "pending") return [];
      return [{
        intentId: intent.intent_id,
        saleId: intent.sale_id,
        provider: intent.provider,
        providerReference: intent.provider_reference,
        paymentCode: intent.payment_code || null,
        providerTransactionId: intent.provider_transaction_id || null,
        checkoutUrl: intent.checkout_url,
        status: intent.status,
        amount: Number(intent.amount),
        currency: String(sale.currency).trim(),
        saleTotal: Number(sale.total),
        amountPaid: Number(sale.amount_paid || 0),
        customerName: sale.customer_name,
        createdAt: intent.created_at,
        updatedAt: intent.updated_at,
      }];
    });
  }

  async function getWebhookIntent(id, provider) {
    if (!id) return null;
    await ensureTables();
    const result = await queryFn(
      `SELECT *
       FROM smartstock_payment_intents
       WHERE id = $1 AND provider = $2
       LIMIT 1`,
      [id, provider],
    );
    return result.rows && result.rows[0];
  }

  async function getWebhookCredentials(intent, provider) {
    return getProviderConfig(provider, {
      adminId: String(intent.admin_id),
      storeId: String(intent.store_id),
    });
  }

  async function handleStripeWebhook({ payload, signature }) {
    let event;
    try {
      event = JSON.parse(Buffer.isBuffer(payload) ? payload.toString("utf8") : String(payload));
    } catch {
      return { accepted: false, reason: "invalid_payload" };
    }
    const session = event && event.data && event.data.object;
    const intent = await getWebhookIntent(
      session && session.client_reference_id,
      "stripe",
    );
    if (!intent) return { accepted: false, reason: "intent_not_found" };
    const credentials = await getWebhookCredentials(intent, "stripe");
    const signed = adapters.verifyStripeWebhookSignature({
      payload,
      signature,
      secret: credentials.webhookSecret,
    });
    if (!signed) return { accepted: false, reason: "invalid_signature" };
    const correlated = adapters.verifyStripeWebhookCorrelation({
      event,
      expected: {
        providerReference: intent.provider_reference,
        clientReferenceId: intent.id,
        amount: Number(intent.expected_amount_minor),
        currency: String(intent.currency).trim(),
      },
    });
    if (
      !correlated ||
      !["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type) ||
      session.payment_status !== "paid"
    ) {
      return { accepted: false, reason: "payment_mismatch" };
    }
    const settled = await settleIntent({
      intent,
      provider: "stripe",
      providerReference: intent.provider_reference,
      providerTransactionId:
        typeof session.payment_intent === "object"
          ? session.payment_intent && session.payment_intent.id
          : session.payment_intent || session.id,
    });
    return { accepted: true, settled, duplicate: !settled };
  }

  async function handlePaystackWebhook({ payload, signature }) {
    let event;
    try {
      event = JSON.parse(Buffer.isBuffer(payload) ? payload.toString("utf8") : String(payload));
    } catch {
      return { accepted: false, reason: "invalid_payload" };
    }
    const data = event && event.data;
    const intentId = data && data.metadata && data.metadata.paymentIntentId;
    const intent = await getWebhookIntent(intentId, "paystack");
    if (!intent) return { accepted: false, reason: "intent_not_found" };
    const credentials = await getWebhookCredentials(intent, "paystack");
    const signed = adapters.verifyPaystackWebhookSignature({
      payload,
      signature,
      secret: credentials.secretKey,
    });
    if (!signed) return { accepted: false, reason: "invalid_signature" };
    const correlated = adapters.verifyPaystackWebhookCorrelation({
      event,
      expected: {
        providerReference: intent.provider_reference,
        amount: Number(intent.expected_amount_minor),
        currency: String(intent.currency).trim(),
      },
    });
    if (!correlated || event.event !== "charge.success" || data.status !== "success") {
      return { accepted: false, reason: "payment_mismatch" };
    }
    const settled = await settleIntent({
      intent,
      provider: "paystack",
      providerReference: intent.provider_reference,
      providerTransactionId: data.id === undefined || data.id === null
        ? data.reference
        : String(data.id),
    });
    return { accepted: true, settled, duplicate: !settled };
  }

  async function handleMpesaCallback({ callback, token }) {
    if (typeof token !== "string" || token.length < 32 || token.length > 256) {
      return { accepted: false, reason: "invalid_callback_token" };
    }
    await ensureTables();
    const result = await queryFn(
      `SELECT *
       FROM smartstock_payment_intents
       WHERE provider = 'mpesa' AND callback_token_hash = $1
       LIMIT 1`,
      [hashCallbackToken(token)],
    );
    const intent = result.rows && result.rows[0];
    if (!intent || intent.status !== "pending") {
      return { accepted: false, reason: "intent_not_found" };
    }
    let expectedToken;
    try {
      expectedToken = decryptSecretFn({
        ciphertext: intent.callback_token_ciphertext,
        iv: intent.callback_token_iv,
        authTag: intent.callback_token_auth_tag,
      });
    } catch {
      return { accepted: false, reason: "invalid_callback_token" };
    }
    const stkCallback =
      callback && callback.Body && callback.Body.stkCallback
        ? callback.Body.stkCallback
        : callback && callback.stkCallback;
    if (
      !stkCallback ||
      String(stkCallback.ResultCode) !== "0" ||
      !intent.provider_reference ||
      !adapters.verifyMpesaCallbackCorrelation({
        callback,
        receivedToken: token,
        expectedToken,
        checkoutRequestId: intent.provider_reference,
        expectedAmount: Number(intent.expected_amount),
        expectedCurrency: String(intent.currency).trim(),
      })
    ) {
      return { accepted: false, reason: "payment_mismatch" };
    }
    const settled = await settleIntent({
      intent,
      provider: "mpesa",
      providerReference: intent.provider_reference,
      providerTransactionId: (stkCallback.CallbackMetadata?.Item || [])
        .find((item) => item && item.Name === "MpesaReceiptNumber")?.Value,
    });
    return { accepted: true, settled, duplicate: !settled };
  }

  async function confirmManualTerminal({ user, intentId, reference, amount, currency }) {
    const tenant = tenantFromUser(user);
    await ensureTables();
    const intent = await findIntent(intentId, "terminal", tenant);
    if (!intent) throw httpError("Terminal payment intent not found for this store", 404);
    if (intent.status !== "pending") {
      throw httpError("Terminal payment intent is no longer pending", 409);
    }
    const normalizedReference = typeof reference === "string" ? reference.trim() : "";
    const normalizedCurrency = typeof currency === "string" ? currency.trim().toUpperCase() : "";
    if (
      !normalizedReference ||
      normalizedReference !== intent.provider_reference ||
      roundedMoney(amount, intent.currency) !== roundedMoney(intent.expected_amount, intent.currency) ||
      normalizedCurrency !== String(intent.currency).trim().toUpperCase()
    ) {
      throw httpError("Terminal confirmation does not match the expected reference, amount, and currency", 409);
    }
    const settled = await settleIntent({
      intent,
      provider: "terminal",
      providerReference: intent.provider_reference,
      providerTransactionId: normalizedReference,
      confirmedBy: user.id,
    });
    if (!settled) throw httpError("Sale could not be settled; verify its current payment state", 409);
    return getPaymentStatus({ user, intentId });
  }

  async function resolveManualMpesa({ user, intentId, receiptCode, amount, paymentSource }) {
    const tenant = tenantFromUser(user);
    await ensureTables();
    const intent = await findIntent(intentId, "mpesa", tenant);
    if (!intent) throw httpError("M-Pesa payment intent not found for this store", 404);
    if (!["pending", "failed"].includes(intent.status)) {
      throw httpError("M-Pesa payment intent is no longer unresolved", 409);
    }

    const normalizedCode = typeof receiptCode === "string"
      ? receiptCode.trim().toUpperCase()
      : "";
    const normalizedSource = typeof paymentSource === "string"
      ? paymentSource.trim()
      : "";
    if (!/^[A-Z0-9]{6,32}$/.test(normalizedCode)) {
      throw httpError("Enter a valid M-Pesa transaction receipt code", 400);
    }
    if (!normalizedSource || normalizedSource.length > 160) {
      throw httpError("Enter the Paybill or Till used for this payment", 400);
    }
    if (roundedMoney(amount, intent.currency) !== roundedMoney(intent.expected_amount, intent.currency)) {
      throw httpError("Payment amount does not match the outstanding sale balance", 409);
    }

    const otherPendingIntent = await queryFn(
      `SELECT id
       FROM smartstock_payment_intents
       WHERE sale_id = $1 AND admin_id = $2 AND store_id = $3
         AND status = 'pending' AND id <> $4
       LIMIT 1`,
      [intent.sale_id, tenant.adminId, tenant.storeId, intent.id],
    );
    if (otherPendingIntent.rows?.length) {
      throw httpError("Resolve the active payment attempt for this sale instead", 409);
    }

    const duplicateReceipt = await queryFn(
      `SELECT id
       FROM smartstock_payment_intents
       WHERE provider = 'mpesa' AND UPPER(provider_transaction_id) = $1
         AND admin_id = $2 AND store_id = $3 AND id <> $4
       LIMIT 1`,
      [normalizedCode, tenant.adminId, tenant.storeId, intent.id],
    );
    if (duplicateReceipt.rows?.length) {
      throw httpError("This M-Pesa receipt code has already been recorded", 409);
    }

    const manualResolution = {
      method: "manual_mpesa_reconciliation",
      source: normalizedSource,
      receiptCode: normalizedCode,
      recordedBy: String(user.id),
      recordedAt: new Date().toISOString(),
    };
    const settled = await settleIntent({
      intent,
      provider: "mpesa",
      providerReference: intent.provider_reference,
      providerTransactionId: normalizedCode,
      confirmedBy: user.id,
      manualResolution,
      allowFailed: true,
    });
    if (!settled) throw httpError("Sale could not be resolved; refresh its payment status", 409);
    return getPaymentStatus({ user, intentId });
  }

  return {
    ensureTables,
    createCheckout,
    createManualTerminalIntent,
    getPaymentStatus,
    listRecentIntents,
    handleStripeWebhook,
    handlePaystackWebhook,
    handleMpesaCallback,
    confirmManualTerminal,
    resolveManualMpesa,
  };
}

module.exports = { createPaymentService };
