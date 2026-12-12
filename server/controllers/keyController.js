// controllers/keyController.js
// PostgreSQL-backed product key validation & assignment

const asyncHandler = require("express-async-handler");
const { query, getPool } = require("../config/db"); 

/* =====================================================
   @desc    Validate product key
   @route   POST /api/keys/validate
   @access  Public
===================================================== */
const validateKey = asyncHandler(async (req, res) => {
  const { key } = req.body;

  if (!key) {
    res.status(400);
    throw new Error("Key required");
  }

  const { rows } = await query(
    `
    SELECT used
    FROM product_keys
    WHERE key = $1
    `,
    [key]
  );

  if (!rows.length) {
    return res.json({ valid: false });
  }

  res.json({
    valid: !rows[0].used,
  });
});

/* =====================================================
   @desc    Assign product key to email
   @route   POST /api/keys/assign
   @access  Public (called after signup)
===================================================== */
const assignKey = asyncHandler(async (req, res) => {
  const { email, productKey } = req.body;

  if (!email || !productKey) {
    res.status(400);
    throw new Error("Email and product key are required");
  }

  const normalizedEmail = email.toLowerCase().trim();
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const keyResult = await client.query(
      `UPDATE product_keys
       SET used = true,
           assigned_email = $1
       WHERE key = $2 AND used = false
       RETURNING id`,
      [normalizedEmail, productKey]
    );

    if (!keyResult.rowCount) {
      await client.query("ROLLBACK");
      res.status(400);
      throw new Error("Invalid or used product key");
    }

    await client.query(
      `INSERT INTO licensed_users (
        email,
        product_key,
        activated,
        activated_at
      ) VALUES ($1, $2, true, now())
      ON CONFLICT (email)
      DO UPDATE SET
        product_key = EXCLUDED.product_key,
        activated = true,
        activated_at = now()`,
      [normalizedEmail, productKey]
    );

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  res.json({ success: true });
});

module.exports = {
  validateKey,
  assignKey,
};
