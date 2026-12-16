const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-customer-credit-"));
process.env.SMARTSTOCK_APP_DATA = appData;
delete process.env.DATABASE_URL;
delete process.env.SMARTSTOCK_DATABASE_URL;

const db = require("../sqlite");
const {
  createCustomerCredit,
  issueCustomerCreditItems,
  listCustomerCredit,
  updateCustomerCredit,
  recordCustomerCreditPayment,
  listCustomerCreditEvents,
} = require("../controllers/customerCreditController");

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
  user: { id: adminId, adminId, storeId, name: "Store cashier" },
  params: {},
  body: {},
  ...extra,
});
const yesterday = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

function addInventoryItem({ adminId, storeId, sku, quantity, retailPrice, barcode = null }) {
  const result = db.run(
    `INSERT INTO local_items (
       sku, barcode, name, retail_price, quantity, adminId, storeId
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [sku, barcode, `${sku} product`, retailPrice, quantity, adminId, storeId]
  );
  return result.lastInsertRowid;
}

test("manual customer credit accounts require complete details and remain store-scoped", async () => {
  const creditId = "9c12d42b-c442-491a-bdd1-93ba93ee8b7e";
  const body = {
    creditId,
    name: "  Alex Customer ",
    phone: " 0712345678 ",
    idNumber: " ab 123 ",
    balance: 450,
    dueDate: tomorrow(),
  };
  const created = await invoke(
    createCustomerCredit,
    requestFor("credit-admin-a", "credit-store-a", {
      body,
    })
  );
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.name, "Alex Customer");
  assert.equal(created.body.idNumber, "AB123");
  assert.equal(created.body.balance, 450);
  assert.equal(created.body.flag, "green");
  const replay = await invoke(
    createCustomerCredit,
    requestFor("credit-admin-a", "credit-store-a", { body })
  );
  assert.equal(replay.body.replayed, true);

  const ownAccounts = await invoke(
    listCustomerCredit,
    requestFor("credit-admin-a", "credit-store-a")
  );
  const otherAccounts = await invoke(
    listCustomerCredit,
    requestFor("credit-admin-b", "credit-store-b")
  );
  assert.equal(ownAccounts.body.length, 1);
  assert.equal(otherAccounts.body.length, 0);

  await assert.rejects(
    invoke(
      createCustomerCredit,
      requestFor("credit-admin-a", "credit-store-a", {
        body: { name: "Missing ID", phone: "0711111111", balance: 1, dueDate: tomorrow() },
      })
    ),
    /customer ID number is required/
  );
});

test("borrowed items are snapshotted, deducted once, and added to the credit balance", async () => {
  const itemId = addInventoryItem({
    adminId: "items-admin",
    storeId: "items-store",
    sku: "RICE-1",
    quantity: 8,
    retailPrice: 75,
    barcode: "123456789",
  });
  const creditId = "e9c2f6d4-6ef9-4eba-a83d-357ed1e015d0";
  const body = {
    creditId,
    name: "Borrowing Customer",
    phone: "0711111111",
    idNumber: "ITEMS-1",
    dueDate: tomorrow(),
    items: [{ itemId: String(itemId), quantity: 2 }],
  };
  const created = await invoke(
    createCustomerCredit,
    requestFor("items-admin", "items-store", { body })
  );
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.balance, 150);
  assert.equal(created.body.items[0].name, "RICE-1 product");
  assert.equal(db.get("SELECT quantity FROM local_items WHERE id = ?", [itemId]).quantity, 6);

  const replay = await invoke(
    createCustomerCredit,
    requestFor("items-admin", "items-store", { body })
  );
  assert.equal(replay.body.replayed, true);
  assert.equal(db.get("SELECT quantity FROM local_items WHERE id = ?", [itemId]).quantity, 6);

  const issueId = "39d9fa47-6ba0-4bfc-a718-b75e75a3468d";
  const issueRequest = requestFor("items-admin", "items-store", {
    params: { accountId: creditId },
    body: { issueId, items: [{ itemId: String(itemId), quantity: 1 }] },
  });
  const issued = await invoke(issueCustomerCreditItems, issueRequest);
  assert.equal(issued.statusCode, 201);
  assert.equal(issued.body.account.balance, 225);
  assert.equal(issued.body.account.items.length, 2);
  assert.equal(db.get("SELECT quantity FROM local_items WHERE id = ?", [itemId]).quantity, 5);

  const issueReplay = await invoke(issueCustomerCreditItems, issueRequest);
  assert.equal(issueReplay.body.replayed, true);
  assert.equal(issueReplay.body.account.balance, 225);
  assert.equal(db.get("SELECT quantity FROM local_items WHERE id = ?", [itemId]).quantity, 5);

  await assert.rejects(
    invoke(
      issueCustomerCreditItems,
      requestFor("items-admin", "items-store", {
        params: { accountId: creditId },
        body: { items: [{ itemId: String(itemId), quantity: 20 }] },
      })
    ),
    /Insufficient stock/
  );
  assert.equal(db.get("SELECT quantity FROM local_items WHERE id = ?", [itemId]).quantity, 5);
  assert.equal(db.get("SELECT balance FROM customer_credit_accounts WHERE id = ?", [creditId]).balance, 225);

  await assert.rejects(
    invoke(
      issueCustomerCreditItems,
      requestFor("other-admin", "other-store", {
        params: { accountId: creditId },
        body: { items: [{ itemId: String(itemId), quantity: 1 }], dueDate: tomorrow() },
      })
    ),
    /Customer credit account not found/
  );
});

test("customer credit payments are idempotent and balance edits require a reason", async () => {
  const created = await invoke(
    createCustomerCredit,
    requestFor("payment-admin", "payment-store", {
      body: {
        name: "Sam Customer",
        phone: "0700000000",
        idNumber: "ID-44",
        balance: 300,
        dueDate: tomorrow(),
      },
    })
  );
  const accountId = created.body.id;
  const paymentId = "f9a43cbe-a023-4e31-9962-9b5b79e7b662";
  const paymentRequest = requestFor("payment-admin", "payment-store", {
    params: { accountId },
    body: { paymentId, amount: 125, paymentMethod: "mpesa", reference: "ABC123" },
  });
  const payment = await invoke(recordCustomerCreditPayment, paymentRequest);
  assert.equal(payment.body.account.balance, 175);
  assert.equal(payment.body.payment.balanceBefore, 300);
  assert.equal(payment.body.payment.balanceAfter, 175);

  const replay = await invoke(recordCustomerCreditPayment, paymentRequest);
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.account.balance, 175);
  await assert.rejects(
    invoke(
      recordCustomerCreditPayment,
      requestFor("payment-admin", "payment-store", {
        params: { accountId },
        body: { paymentId, amount: 100, paymentMethod: "mpesa", reference: "ABC123" },
      })
    ),
    /different payment details/
  );

  await assert.rejects(
    invoke(
      updateCustomerCredit,
      requestFor("payment-admin", "payment-store", {
        params: { accountId },
        body: { balance: 200 },
      })
    ),
    /Provide a reason/
  );
  const adjusted = await invoke(
    updateCustomerCredit,
    requestFor("payment-admin", "payment-store", {
      params: { accountId },
      body: { balance: 200, reason: "Corrected initial debt" },
    })
  );
  assert.equal(adjusted.body.balance, 200);

  const events = await invoke(
    listCustomerCreditEvents,
    requestFor("payment-admin", "payment-store")
  );
  assert.deepEqual(events.body.map(({ eventType }) => eventType), [
    "balance_adjustment",
    "payment",
    "created",
  ]);
});

test("overdue incidents count once per unpaid episode and permanent red persists", async () => {
  const created = await invoke(
    createCustomerCredit,
    requestFor("flag-admin", "flag-store", {
      body: {
        name: "Late Customer",
        phone: "0799999999",
        idNumber: "LATE-1",
        balance: 100,
        dueDate: yesterday(),
      },
    })
  );
  const accountId = created.body.id;
  assert.equal(created.body.flag, "temporary_red");
  assert.equal(created.body.lateIncidentCount, 1);

  const payOff = async (amount, paymentId) => invoke(
    recordCustomerCreditPayment,
    requestFor("flag-admin", "flag-store", {
      params: { accountId },
      body: { amount, paymentId, paymentMethod: "cash" },
    })
  );
  const issueNextCredit = async (balance) => invoke(
    updateCustomerCredit,
    requestFor("flag-admin", "flag-store", {
      params: { accountId },
      body: { balance, dueDate: yesterday(), reason: "New credit issued" },
    })
  );

  const extendedDueDate = await invoke(
    updateCustomerCredit,
    requestFor("flag-admin", "flag-store", {
      params: { accountId },
      body: { dueDate: tomorrow() },
    })
  );
  assert.equal(extendedDueDate.body.flag, "temporary_red");
  assert.equal(extendedDueDate.body.lateIncidentCount, 1);

  await payOff(100, "c21e0a20-a972-4a2d-b2f4-6cc8a8bca160");
  assert.equal((await issueNextCredit(75)).body.lateIncidentCount, 2);
  await payOff(75, "b03c31cc-8e17-4cb7-bd08-0be0aa3e86d5");
  const thirdIncident = await issueNextCredit(50);
  assert.equal(thirdIncident.body.lateIncidentCount, 3);
  assert.equal(thirdIncident.body.flag, "permanent_red");

  const paidOff = await payOff(50, "e3f7de03-e9f1-468b-bbd0-e2e08a627d9d");
  assert.equal(paidOff.body.account.balance, 0);
  assert.equal(paidOff.body.account.flag, "permanent_red");
});

test.after(() => {
  db.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
