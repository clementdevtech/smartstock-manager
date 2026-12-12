const cron = require("node-cron");
const sendEmail = require("../utils/sendEmail");
const { query } = require("../config/db");
const { queryForStore } = require("../services/storeDatabase");
const { detectLeaks } = require("../services/profitLeakService");

cron.schedule("0 8 1 * *", async () => {
  const stores = await query(`
    SELECT u.id::text AS admin_id, u.email, s.id::text AS store_id, s.name AS store_name
    FROM users u
    JOIN stores s ON s.admin_id::text = u.id::text
    WHERE LOWER(u.role) = 'admin'
  `);

  for (const store of stores.rows) {
    try {
      const sales = await queryForStore(
        store.admin_id,
        store.store_id,
        `SELECT COALESCE(SUM(gross_profit), 0) AS profit
         FROM smartstock_sales
         WHERE admin_id = $1 AND store_id = $2 AND voided = false`,
        [store.admin_id, store.store_id]
      );

      const expenses = await queryForStore(
        store.admin_id,
        store.store_id,
        `SELECT expense_type, SUM(amount) total
         FROM smartstock_expenses
         WHERE admin_id = $1 AND store_id = $2
         GROUP BY expense_type`,
        [store.admin_id, store.store_id]
      );

      const profit = Number(sales.rows[0].profit || 0);
      const leaks = detectLeaks({ profit, expenses: expenses.rows });

      await sendEmail(
        store.email,
        "📊 SmartStock Monthly Financial Report",
        `
        <h2>${store.store_name} Monthly Summary</h2>
        <p>Profit: ${profit}</p>
        <ul>${leaks.map(l => `<li>${l}</li>`).join("")}</ul>
        `
      );
    } catch (error) {
      console.error(`Monthly report failed for store ${store.store_id}:`, error.message);
    }
  }
});
