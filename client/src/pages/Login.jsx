import { useContext, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { motion } from "framer-motion";
import { Eye, EyeOff, Fingerprint, Loader2 } from "lucide-react";
import { useNavigate } from "react-router-dom"; 
import { AuthContext } from "../context/AuthContext";
import { login } from "../services/auth";
import { useToast } from "../hooks/use-toast";
import { Link } from "react-router-dom";
import { getStaffHomePath } from "../config/staffAccess";
import {
  api,
  API_MODE_KEY,
  cacheDesktopOfflineSession,
  saveAuthToken,
} from "../utils/api";
import { saveOfflineScannerGrant } from "../services/scanner/offlineScannerSession";
import AuthExperienceShell from "../components/AuthExperienceShell";
import { getAuthErrorMessage } from "../utils/authError";
import { hasAdminDeviceSetup, requiresAdminDeviceSetup } from "../utils/deviceSetup";
import {
  authenticateBiometricQuickSignIn,
  clearBiometricQuickSignIn,
  enableBiometricQuickSignIn,
  getBiometricStatus,
  isAndroidApp,
} from "../services/biometricAuth";
import { getBiometricEligibility } from "../services/employeeBiometricPolicy";

import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardFooter,
} from "../components/ui/card";

import { Button } from "../components/ui/button";

export default function Login() {
  const { loginUser, offlineGrantAvailable, enterOfflineScanner } = useContext(AuthContext);
  const navigate = useNavigate();
  const { toast } = useToast();
  const { register, handleSubmit } = useForm();

  const [loading, setLoading] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [remember, setRemember] = useState(true);
  const [biometricStatus, setBiometricStatus] = useState(null);
  const [biometricOptIn, setBiometricOptIn] = useState(false);
  const [biometricWorking, setBiometricWorking] = useState(false);
  const [biometricError, setBiometricError] = useState("");

  useEffect(() => {
    if (!isAndroidApp()) return undefined;
    let active = true;
    getBiometricStatus()
      .then((status) => {
        if (!active) return;
        setBiometricStatus(status);
        setBiometricOptIn(status.hasCredential);
      })
      .catch((error) => {
        if (active) {
          setBiometricError(error.message || "Biometric sign-in is unavailable.");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const navigateAfterLogin = (user) => {
    if (user.role?.toLowerCase() === "superadmin") {
      navigate("/super-admin", { replace: true });
    } else if (user.role?.toLowerCase() === "admin") {
      navigate("/dashboard", { replace: true });
    } else {
      navigate(getStaffHomePath(user), { replace: true });
    }
  };

  const onSubmit = async (data) => {
    setLoading(true);
    setBiometricError("");

    try {
      const res = await login(data.email, data.password);

      if (
        requiresAdminDeviceSetup(res.user) &&
        !(await hasAdminDeviceSetup(res.user.adminId))
      ) {
        toast({
          title: "Administrator setup required",
          description: "Ask your store administrator to sign in on this device first.",
          variant: "destructive",
        });
        return;
      }

      if (["employee", "user"].includes(res.user.role?.toLowerCase())) {
        void cacheDesktopOfflineSession(data);
      }

      let secureSessionWarning = "";
      try {
        await saveAuthToken(res.token, remember);
      } catch (storageError) {
        if (!window.electronAPI?.isDesktop || !remember) throw storageError;
        await saveAuthToken(res.token, false);
        secureSessionWarning = "Secure storage is unavailable; this sign-in will last only until this window closes.";
      }

      let offlineGrantSaved = false;
      if (window.electronAPI?.isDesktop && localStorage.getItem(API_MODE_KEY) === "hosted") {
        try {
          offlineGrantSaved = await saveOfflineScannerGrant(res.user);
        } catch (grantError) {
          secureSessionWarning = grantError.message || "Offline scanner access could not be secured on this device.";
        }
      } else if (window.electronAPI?.isDesktop) {
        try {
          await window.electronAPI.clearOfflineScannerGrant?.();
        } catch (grantError) {
          console.error("Previous offline scanner grant could not be cleared:", grantError);
        }
      }

      let biometricSetupMessage = "";
      if (isAndroidApp()) {
        try {
          if (!biometricOptIn) {
            await clearBiometricQuickSignIn();
            setBiometricStatus(await getBiometricStatus());
          } else {
            const eligibility = await getBiometricEligibility();
            if (!eligibility.allowed) {
              await clearBiometricQuickSignIn();
              setBiometricStatus(await getBiometricStatus());
              biometricSetupMessage = "Your store manager has not enabled biometric sign-in for this employee account.";
            } else {
              if (biometricStatus?.hasCredential) {
                await clearBiometricQuickSignIn();
              }
              await enableBiometricQuickSignIn(res.token);
              setBiometricStatus(await getBiometricStatus());
            }
          }
        } catch (error) {
          biometricSetupMessage = error.message || "Biometric quick sign-in could not be set up.";
        }
      }

      /**
       * ✅ Hydrate AuthContext
       */
      loginUser(res.user, { offlineGrantAvailable: offlineGrantSaved });

      toast({
        title: "Welcome back!",
        description: `Logged in as ${res.user.email}`,
      });
      if (secureSessionWarning) {
        toast({
          title: "Offline access unavailable",
          description: secureSessionWarning,
          variant: "destructive",
        });
      }
      if (biometricSetupMessage) {
        toast({
          title: "Biometric sign-in was not enabled",
          description: biometricSetupMessage,
          variant: "destructive",
        });
      }
      navigateAfterLogin(res.user);
    } catch (err) {
      toast({
        title: "Login failed",
        description: getAuthErrorMessage(err),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const onBiometricLogin = async () => {
    setBiometricWorking(true);
    setBiometricError("");
    try {
      const { token } = await authenticateBiometricQuickSignIn();
      await saveAuthToken(token, true);

      const user = await api("/api/auth/me", "GET");
      const eligibility = await getBiometricEligibility();
      if (!eligibility.allowed) {
        await clearBiometricQuickSignIn();
        setBiometricStatus(await getBiometricStatus());
        throw new Error("Biometric sign-in is no longer allowed for this account. Sign in with your password.");
      }

      loginUser(user);
      navigateAfterLogin(user);
    } catch (error) {
      localStorage.removeItem("token");
      sessionStorage.removeItem("token");
      if (error.status === 401) {
        await clearBiometricQuickSignIn().catch((clearError) => {
          setBiometricError(clearError.message || "Could not remove the expired biometric sign-in.");
        });
      }
      try {
        setBiometricStatus(await getBiometricStatus());
      } catch (statusError) {
        setBiometricError(statusError.message || "Could not refresh biometric sign-in status.");
      }
      toast({
        title: "Biometric sign-in failed",
        description: error.message || "Use your email and password to sign in.",
        variant: "destructive",
      });
    } finally {
      setBiometricWorking(false);
    }
  };

  const onOfflineScanner = async () => {
    try {
      await enterOfflineScanner();
      navigate("/inventory", { replace: true });
    } catch (error) {
      toast({
        title: "Offline scanner unavailable",
        description: error.message || "Connect and sign in again to enable offline scanning.",
        variant: "destructive",
      });
    }
  };

  const onRemoveBiometricLogin = async () => {
    setBiometricWorking(true);
    setBiometricError("");
    try {
      await clearBiometricQuickSignIn();
      setBiometricStatus(await getBiometricStatus());
      setBiometricOptIn(false);
      toast({
        title: "Biometric sign-in removed",
        description: "This device will require your password next time.",
      });
    } catch (error) {
      setBiometricError(error.message || "Could not remove biometric sign-in.");
    } finally {
      setBiometricWorking(false);
    }
  };

  return (
    <AuthExperienceShell>
      <motion.div
        initial={{ opacity: 0, y: 50 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="mx-auto w-full max-w-md"
      >
        <Card className="rounded-3xl border border-border bg-card text-card-foreground shadow-xl shadow-slate-950/5">
          <CardHeader>
            <CardTitle className="text-center text-2xl font-semibold">
              Welcome back
            </CardTitle>
            <p className="text-center text-sm text-muted-foreground">Sign in to continue to your workspace.</p>
          </CardHeader>

          <form onSubmit={handleSubmit(onSubmit)}>
            <CardContent className="space-y-6">

              {/* Email */}
              <label className="block space-y-2 text-sm font-medium">
                <span>Email address</span>
                <input
                  {...register("email")}
                  id="login-email"
                  type="email"
                  required
                  autoComplete="username"
                  placeholder="you@business.com"
                  className="w-full rounded-xl border border-border bg-input px-3 py-3.5 outline-none transition focus:ring-2 focus:ring-emerald-500"
                />
              </label>

              {/* Password */}
              <label className="block space-y-2 text-sm font-medium">
                <span>Password</span>
                <div className="relative">
                <input
                  {...register("password")}
                  id="login-password"
                  type={showPass ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  className="w-full rounded-xl border border-border bg-input px-3 py-3.5 pr-12 outline-none transition focus:ring-2 focus:ring-emerald-500"
                />

                <button
                  type="button"
                  aria-label={showPass ? "Hide password" : "Show password"}
                  className="absolute right-3 top-3 text-muted-foreground"
                  onClick={() => setShowPass((visible) => !visible)}
                >
                  {showPass ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
                </div>

              </label>

              {/* Remember Me */}
              <div className="flex items-center justify-between">
                <label className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={() => setRemember(!remember)}
                  />
                  <span className="text-muted-foreground">Remember me</span>
                </label>

                <Link to="/forgot-password" className="text-sm font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-400" >Forgot password?</Link>
              </div>

              {biometricStatus?.available && (
                <label className="flex items-start gap-2 text-sm text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={biometricOptIn}
                    onChange={(event) => setBiometricOptIn(event.target.checked)}
                    disabled={loading || biometricWorking}
                    className="mt-0.5"
                  />
                  <span>Enable fingerprint quick sign-in on this Android device</span>
                </label>
              )}
              {biometricStatus?.supported && !biometricStatus.available && !biometricStatus.hasCredential && (
                <p className="text-sm text-muted-foreground">
                  Enroll a fingerprint in Android Settings to enable biometric quick sign-in.
                </p>
              )}
              {biometricStatus && !biometricStatus.supported && (
                <p className="text-sm text-muted-foreground">
                  This Android device does not support strong biometric sign-in.
                </p>
              )}
              {biometricError && (
                <p role="alert" className="text-sm text-destructive">{biometricError}</p>
              )}

            </CardContent>

            <CardFooter className="flex flex-col space-y-3">
              {offlineGrantAvailable && window.electronAPI?.isDesktop && (
                <div className="w-full space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-center dark:border-amber-900 dark:bg-amber-950/30">
                  <p className="text-xs text-amber-900 dark:text-amber-200">
                    A saved local scanner session is available for up to 24 hours. Online inventory, sales, and account features remain unavailable.
                  </p>
                  <Button
                    type="button"
                    onClick={onOfflineScanner}
                    disabled={loading || biometricWorking}
                    className="w-full border border-amber-600 bg-transparent font-semibold text-amber-800 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-950"
                  >
                    Open offline scanner
                  </Button>
                </div>
              )}
              {biometricStatus?.hasCredential && (
                <>
                  <Button
                    type="button"
                    onClick={onBiometricLogin}
                    disabled={loading || biometricWorking}
                    className="w-full border border-emerald-600 bg-transparent font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950"
                  >
                    {biometricWorking
                      ? <Loader2 className="mr-2 animate-spin" size={18} />
                      : <Fingerprint className="mr-2" size={18} />}
                    {biometricWorking ? "Checking fingerprint…" : "Sign in with fingerprint"}
                  </Button>
                  <button
                    type="button"
                    onClick={onRemoveBiometricLogin}
                    disabled={loading || biometricWorking}
                    className="text-xs text-muted-foreground underline underline-offset-2 disabled:opacity-50"
                  >
                    Remove saved fingerprint sign-in
                  </button>
                </>
              )}
              <Button
                type="submit"
                disabled={loading}
                className="w-full bg-emerald-600 font-semibold text-white hover:bg-emerald-700"
              >
                {loading && <Loader2 className="animate-spin mr-2" size={18} />}
                {loading ? "Logging in..." : "Login"}
              </Button>

              <p className="text-sm text-center text-muted-foreground">
                Administrator?{" "}
                <Link to="/register" className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">Create account</Link>
              </p>
            </CardFooter>
          </form>
        </Card>
      </motion.div>
    </AuthExperienceShell>
  );
}
