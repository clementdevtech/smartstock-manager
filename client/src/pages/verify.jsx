import { useState, useEffect } from "react";
import {
  resendCode,
  sendVerificationEmail,
  verifyEmailCode,
} from "../services/auth";
import { useNavigate } from "react-router-dom";
import AuthExperienceShell from "../components/AuthExperienceShell";

export default function VerifyCodePage() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [resendTimer, setResendTimer] = useState(30);

  const navigate = useNavigate();

  // Countdown effect for resend button
  useEffect(() => {
    if (!codeSent || resendTimer === 0) return;
    const interval = setInterval(() => setResendTimer((t) => t - 1), 1000);
    return () => clearInterval(interval);
  }, [codeSent, resendTimer]);

  const handleSendCode = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    try {
      await sendVerificationEmail(email);
      setCodeSent(true);
      setResendTimer(30);
      setMessage("Verification code sent.");
    } catch (err) {
      setMessage(err.response?.data?.message || "Failed to send verification code.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    try {
      const res = await verifyEmailCode(email, code);

      if (res.verified && res.token) {
        setMessage("Email verified! Redirecting to reset password...");
        setTimeout(() => {
          navigate(`/reset-password/${res.token}`);
        }, 1500);
      } else {
        setMessage("Verification did not return a valid reset link. Request a new code.");
      }
    } catch (err) {
      setMessage(err.response?.data?.message || "Verification failed.");
    }

    setLoading(false);
  };

  const handleResend = async () => {
    if (resendTimer > 0) return;
    setResendTimer(30);

    try {
      await resendCode(email);
      setMessage("Code resent successfully!");
    } catch {
      setMessage("Failed to resend code.");
    }
  };

  return (
    <AuthExperienceShell>
      <div className="mx-auto w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900 sm:p-8">
        <h2 className="mb-2 text-2xl font-bold">Verify code</h2>
        <p className="mb-6 text-sm text-slate-500">Enter the code sent to your email to continue.</p>

        {!codeSent ? (
          <form onSubmit={handleSendCode}>
            <label className="block mb-1 font-medium">Email</label>
            <input
              className="mb-4 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 dark:border-slate-700 dark:bg-slate-950"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <button
              disabled={loading}
              className="w-full rounded-xl bg-emerald-600 py-3 font-semibold text-white transition hover:bg-emerald-700"
            >
              {loading ? "Sending..." : "Send Verification Code"}
            </button>
          </form>
        ) : (
          <>
            <form onSubmit={handleVerify}>
              <label className="block mb-1 font-medium">Email</label>
              <input
                className="mb-4 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 dark:border-slate-700 dark:bg-slate-950"
                type="email"
                value={email}
                disabled
              />
              <label className="block mb-1 font-medium">Verification Code</label>
              <input
                className="mb-4 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 dark:border-slate-700 dark:bg-slate-950"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
              <button
                disabled={loading}
                className="w-full rounded-xl bg-emerald-600 py-3 font-semibold text-white transition hover:bg-emerald-700"
              >
                {loading ? "Verifying..." : "Verify Code"}
              </button>
            </form>
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={handleResend}
                disabled={resendTimer > 0 || loading}
                className={`px-4 py-2 rounded text-white ${
                  resendTimer > 0
                    ? "bg-slate-400"
                    : "bg-emerald-600 hover:bg-emerald-700"
                }`}
              >
                {resendTimer > 0 ? `Resend in ${resendTimer}s` : "Resend Code"}
              </button>
            </div>
          </>
        )}

        {message && <p className="text-center mt-4">{message}</p>}
      </div>
    </AuthExperienceShell>
  );
}
