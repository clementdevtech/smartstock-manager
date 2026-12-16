const express = require('express');
const router = express.Router();

const auth = require("../controllers/authController");
const { getUserProfile } = require("../controllers/userController");

const { protect } = require('../middleware/authMiddleware');
const rateLimit = require("express-rate-limit");

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many sign-in attempts. Try again in 15 minutes." },
});

// Keep legacy URLs on the same role-aware, rate-limited auth handlers.
router.post('/register', auth.register);
router.post('/login', loginLimiter, auth.loginUser);

// Protected routes
router.get('/profile', protect, getUserProfile);
router.put("/change-password", protect, auth.resetPassword)

module.exports = router;
