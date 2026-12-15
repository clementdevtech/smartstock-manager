const express = require("express");
const router = express.Router();
const auth = require("../controllers/authController");
const biometric = require("../controllers/biometricController");
const { protect } = require("../middleware/authMiddleware");
const requireAdmin = require("../middleware/adminMiddleware");
const rateLimit = require("express-rate-limit");

const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many sign-in attempts. Try again in 15 minutes." },
});

// EMAIL
router.get("/check-email", auth.checkEmailExists);
router.post("/send-verification-email", passwordResetLimiter, auth.sendVerificationEmail);
router.post("/verify-email-code", passwordResetLimiter, auth.verifyEmailCode);

// PASSWORD RESET (NEW + REQUIRED)
router.post("/request-password-reset", passwordResetLimiter, auth.requestPasswordReset);
router.post("/resend-code", passwordResetLimiter, auth.resendResetCode);
router.post("/verify-reset-code", passwordResetLimiter, auth.verifyResetCode);
router.post("/reset-password", passwordResetLimiter, auth.resetPassword);

// PRODUCT KEY
router.get("/validate-key", auth.validateProductKey);
router.post("/assign-key", protect, requireAdmin, auth.assignProductKeyToEmail);

// INVITE
router.get("/validate-invite", auth.validateInviteCode);

// REGISTER
router.post("/register", auth.register);

// LOGIN
router.post("/login", loginLimiter, auth.loginUser);

router.get("/store-setup", protect, auth.getStoreSetupStatus);
router.get("/stores", protect, auth.listAdminStores);
router.post("/select-store", protect, auth.selectAdminStore);

//me 
router.get("/me", protect, auth.getMe);
router.get("/biometric-eligibility", protect, biometric.getEligibility);
router.get("/employee-biometric-policy", protect, biometric.getPolicy);
router.put("/employee-biometric-policy", protect, biometric.updatePolicy);


module.exports = router;
