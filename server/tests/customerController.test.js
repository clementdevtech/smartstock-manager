const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-customers-"));
process.env.SMARTSTOCK_APP_DATA = appData;
delete process.env.DATABASE_URL;
delete process.env.SMARTSTOCK_DATABASE_URL;

const db = require("../sqlite");
const {
  createCustomer,
  updateCustomer,
  listCustomers,
  getCustomerHistory,
} = require("../controllers/customerController");

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

async function invoke(handler, req) {
  const res = createResponse();
  let nextError = null;
  await handler(req, res, (error) => {
    nextError = error;
  });
  if (nextError) throw nextError;
  return res;
}

const requestFor = (adminId, storeId, extra = {}) => ({
  user: { id: adminId, adminId, storeId },
  query: {},
  params: {},
  body: {},
  ...extra,
});

test("customer profiles are normalized and isolated to their store", async () => {
  const created = await invoke(
    createCustomer,
    requestFor("admin-a", "store-a", {
      body: {
        name: "  Alex Customer ",
        phone: " 0712345678 ",
        email: " ALEX@EXAMPLE.COM ",
      },
    })
  );

  assert.equal(created.statusCode, 201);
  assert.equal(created.body.name, "Alex Customer");
  assert.equal(created.body.phone, "0712345678");
  assert.equal(created.body.email, "alex@example.com");

  const ownCustomers = await invoke(
    listCustomers,
    requestFor("admin-a", "store-a")
  );
  const otherCustomers = await invoke(
    listCustomers,
    requestFor("admin-b", "store-b")
  );

  assert.equal(ownCustomers.body.length, 1);
  assert.equal(ownCustomers.body[0].id, created.body.id);
  assert.equal(otherCustomers.body.length, 0);
});

test("local users without a store use an isolated default customer tenant", async () => {
  const created = await invoke(createCustomer, {
    user: { id: "local-user-42", role: "user", authSource: "sqlite" },
    body: { name: "Local Customer" },
  });

  assert.equal(created.statusCode, 201);
  const stored = db.get(
    "SELECT adminId, storeId FROM local_customers WHERE id = ?",
    [created.body.id]
  );
  assert.equal(stored.adminId, "local-user-42");
  assert.equal(stored.storeId, "default-store");
});

test("customer updates and purchase history are scoped to the owning store", async () => {
  const customer = db.get("SELECT * FROM local_customers LIMIT 1");
  const updated = await invoke(
    updateCustomer,
    requestFor("admin-a", "store-a", {
      params: { id: customer.id },
      body: { notes: "Prefers email receipts" },
    })
  );
  assert.equal(updated.body.notes, "Prefers email receipts");

  db.run(
    `INSERT INTO offline_sales (
       saleId, receiptNo, items, total, amountPaid, customerName,
       customerId, storeId, adminId
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ["sale-1", "R-SALE-1", '[{"name":"Tea"}]', 125, 125,
      customer.name, customer.id, "store-a", "admin-a"]
  );

  const history = await invoke(
    getCustomerHistory,
    requestFor("admin-a", "store-a", { params: { id: customer.id } })
  );
  assert.equal(history.body.sales.length, 1);
  assert.equal(history.body.summary.purchaseCount, 1);
  assert.equal(history.body.summary.lifetimeSpend, 125);

  await assert.rejects(
    invoke(
      getCustomerHistory,
      requestFor("admin-b", "store-b", { params: { id: customer.id } })
    ),
    /Customer not found/
  );
});

test.after(() => {
  db.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
