import { useContext, useState } from "react";
import { useForm } from "react-hook-form";
import { motion } from "framer-motion";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useNavigate } from "react-router-dom"; 
import { AuthContext } from "../context/AuthContext";
import { login } from "../services/auth";
import { useToast } from "../hooks/use-toast";
import { Link } from "react-router-dom";
import { getStaffHomePath } from "../config/staffAccess";
import AuthExperienceShell from "../components/AuthExperienceShell";
import { getAuthErrorMessage } from "../utils/authError";
import { cacheDesktopOfflineSession } from "../utils/api";
import { hasAdminDeviceSetup, requiresAdminDeviceSetup } from "../utils/deviceSetup";

import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardFooter,
} from "../components/ui/card";

import { Button } from "../components/ui/button";

export default function Login() {
  const { loginUser } = useContext(AuthContext);
  const navigate = useNavigate();
  const { toast } = useToast();
  const { register, handleSubmit } = useForm();

  const [loading, setLoading] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [remember, setRemember] = useState(true);

  const onSubmit = async (data) => {
    setLoading(true);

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

      /**
       * ✅ IMPORTANT
       * Token MUST be stored BEFORE updating context
       */
      if (remember) {
        localStorage.setItem("token", res.token);
      } else {
        sessionStorage.setItem("token", res.token);
      }

      /**
       * ✅ Hydrate AuthContext
       */
      loginUser(res.user);

      toast({
        title: "Welcome back!",
        description: `Logged in as ${res.user.email}`,
      });

      /**
       * SPA-safe navigation (NO PAGE RELOAD)
       */
      if (res.user.role?.toLowerCase() === "superadmin") {
        navigate("/super-admin", { replace: true });
      } else if (res.user.role?.toLowerCase() === "admin") {
        navigate("/dashboard", { replace: true });
      } else {
        navigate(getStaffHomePath(res.user), { replace: true });
      }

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

            </CardContent>

            <CardFooter className="flex flex-col space-y-3">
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
