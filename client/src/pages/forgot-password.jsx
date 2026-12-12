import { useState, useEffect, useRef } from "react";
import { sendVerificationEmail, resendCode, verifyEmailCode } from "../services/auth";
import { useNavigate } from "react-router-dom";
import AuthExperienceShell from "../components/AuthExperienceShell";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [resendTimer, setResendTimer] = useState(30);
  const navigate = useNavigate();

  useEffect(() => {
    if (!codeSent || resendTimer === 0) return;
    const interval = setInterval(() => setResendTimer((t) => t - 1), 1000);
    return () => clearInterval(interval);
  }, [codeSent, resendTimer]);

  const handleSendCode = async (e) => {
    e.preventDefault();
    setMessage("");
    setLoading(true);

    try {
      await sendVerificationEmail(email);
      setMessage("Verification code sent!");
      setCodeSent(true);
      setResendTimer(30);
    } catch (err) {
      setMessage(err.response?.data?.message || "Error sending code.");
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
        <h2 className="mb-2 text-2xl font-bold">Forgot password</h2>
        <p className="mb-6 text-sm text-slate-500">We’ll send a verification code to your email.</p>

        <form onSubmit={handleSendCode}>
          <label className="block mb-1 font-medium">Email</label>
          <input
            type="email"
            className="mb-4 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 dark:border-slate-700 dark:bg-slate-950"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            disabled={codeSent}
          />
          <button
            type="submit"
            disabled={loading || codeSent}
            className="w-full rounded-xl bg-emerald-600 py-3 font-semibold text-white transition hover:bg-emerald-700"
          >
            {loading ? "Sending..." : "Send Verification Code"}
          </button>
        </form>

        {codeSent && (
          <>
            <div className="mt-4 text-center">
              <button
                onClick={handleResend}
                disabled={resendTimer > 0}
                className={`px-4 py-2 rounded text-white ${
                  resendTimer > 0 ? "bg-slate-400" : "bg-emerald-600 hover:bg-emerald-700"
                }`}
              >
                {resendTimer > 0 ? `Resend in ${resendTimer}s` : "Resend Code"}
              </button>
            </div>
            <div className="mt-6 border-t pt-4">
              <VerifyCodePanel email={email} navigate={navigate} />
            </div>
          </>
        )}

        {message && <p className="text-center mt-4">{message}</p>}
      </div>
    </AuthExperienceShell>
  );
}

function VerifyCodePanel({ email, navigate }) {
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const codeInputRef = useRef(null);

  useEffect(() => {
    codeInputRef.current?.focus();
  }, []);

  const handleVerify = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    try {
      const res = await verifyEmailCode(email, code);
      if (res.verified && res.token) {
        setMessage("Verified! Redirecting...");
        setTimeout(() => navigate(`/reset-password/${res.token}`), 1000);
      } else {
        setMessage("Invalid or expired code.");
      }
    } catch {
      setMessage("Verification failed.");
    }

    setLoading(false);
  };

  return (
    <>
      <h3 className="text-xl font-bold mb-2">Verify Code</h3>
      <form onSubmit={handleVerify}>
        <label className="block font-medium mb-1">Enter Code</label>
        <input
          ref={codeInputRef}
          type="text"
          className="w-full border rounded px-3 py-2 mb-4"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
        />
        <button
          type="submit"
          disabled={loading}
          className="w-full bg-green-600 text-white py-2 rounded hover:bg-green-700"
        >
          {loading ? "Checking..." : "Verify Code"}
        </button>
      </form>
      {message && <p className="text-center mt-3">{message}</p>}
    </>
  );
}
