const asyncHandler = require("express-async-handler");
const { query } = require("../config/db");

/* =====================================================
   @desc    Get user profile
   @route   GET /api/users/profile
   @access  Private
===================================================== */
const getUserProfile = asyncHandler(async (req, res) => {
  const { rows } = await query(
    `
    SELECT id, name, email, role, created_at
    FROM users
    WHERE id = $1
    `,
    [req.user.id]
  );

  if (!rows.length) {
    res.status(404);
    throw new Error("User not found");
  }

  const user = rows[0];

  res.json({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.created_at,
  });
});

module.exports = {
  getUserProfile,
};
