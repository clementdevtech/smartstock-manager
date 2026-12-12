import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import AdminDatabaseSetupCard from "./AdminDatabaseSetupCard";
import { api, API_MODE_KEY } from "../utils/api";
import {
  hasAdminDeviceSetup,
  markAdminDeviceSetupComplete,
  requiresAdminDeviceSetup,
} from "../utils/deviceSetup";

export default function StoreDatabaseSetupGate({ user, enabled, onSignOut }) {
  const [status, setStatus] = useState("checking");
  const [error, setError] = useState("");
  const [deviceSetupError, setDeviceSetupError] = useState("");
  const navigate = useNavigate();
  const isAdmin = user?.role?.toLowerCase() === "admin";
  const adminId = user?.adminId || (isAdmin ? user?.id : null);
  const requiresDeviceSetup = requiresAdminDeviceSetup(user);
  const [deviceSetupComplete, setDeviceSetupComplete] = useState(false);
  const canUseLocalOfflineData =
    (requiresDeviceSetup || isAdmin) &&
    deviceSetupComplete &&
    localStorage.getItem(API_MODE_KEY) === "local";

  useEffect(() => {
    let active = true;
    hasAdminDeviceSetup(adminId)
      .then((complete) => {
        if (active) setDeviceSetupComplete(complete);
      })
      .catch((setupError) => {
        console.error("Could not verify device setup:", setupError);
        setDeviceSetupError("This device's administrator setup could not be verified.");
      });
    return () => {
      active = false;
    };
  }, [adminId]);

  const refreshStatus = useCallback(async () => {
    setStatus("checking");
    setError("");
    try {
      const result = await api("/api/auth/store-setup", "GET");
      setStatus(result.configured ? "ready" : "required");
    } catch (statusError) {
      setStatus("error");
      setError(statusError.message || "Could not verify store setup.");
    }
  }, []);

  useEffect(() => {
    if (
      enabled &&
      !canUseLocalOfflineData
    ) {
      refreshStatus();
    }
  }, [canUseLocalOfflineData, enabled, refreshStatus, user?.id]);

  useEffect(() => {
    if (enabled && status === "ready" && isAdmin) {
      markAdminDeviceSetupComplete(adminId)
        .then(() => {
          setDeviceSetupComplete(true);
          setDeviceSetupError("");
        })
        .catch((setupError) => {
          console.error("Could not save device setup:", setupError);
          setDeviceSetupError("This device's administrator setup could not be saved.");
        });
    }
  }, [adminId, enabled, isAdmin, status]);

  if (
    !enabled ||
    canUseLocalOfflineData
  ) {
    return null;
  }

  if (
    status === "ready" &&
    (!requiresDeviceSetup || deviceSetupComplete) &&
    !deviceSetupError
  ) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center overflow-y-auto bg-slate-950/80 p-4">
      <main className="w-full max-w-2xl space-y-5 rounded-3xl bg-white p-5 shadow-2xl dark:bg-slate-950 sm:p-8">
        {status === "checking" && (
          <p role="status" className="text-center text-sm text-slate-600 dark:text-slate-300">
            Checking the store setup…
          </p>
        )}

        {status === "error" && (
          <section className="space-y-4 text-center">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Store setup could not be verified
            </h1>
            <p className="text-sm text-red-600" role="alert">{error}</p>
            <button className="btn-primary" onClick={refreshStatus} type="button">
              Retry
            </button>
            {isAdmin && <AdminDatabaseSetupCard onConfigured={refreshStatus} />}
            {!isAdmin && (
              <button
                className="ml-3 text-sm font-semibold text-slate-700 underline dark:text-slate-200"
                onClick={() => {
                  onSignOut();
                  navigate("/login", { replace: true });
                }}
                type="button"
              >
                Sign out
              </button>
            )}
          </section>
        )}

        {status === "required" && isAdmin && (
          <AdminDatabaseSetupCard onConfigured={refreshStatus} />
        )}

        {status === "required" && !isAdmin && (
          <section className="space-y-4 text-center">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Your store is not ready yet
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Ask your store administrator to finish and verify the store database setup.
              Your account will work after setup is complete.
            </p>
            <button
              className="btn-primary"
              onClick={() => {
                onSignOut();
                navigate("/login", { replace: true });
              }}
              type="button"
            >
              Sign out
            </button>
          </section>
        )}

        {status === "ready" && requiresDeviceSetup && !deviceSetupComplete && (
          <section className="space-y-4 text-center">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Administrator setup required on this device
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {deviceSetupError ||
                "Ask your store administrator to sign in on this device once before linked employee and manager accounts can use it."}
            </p>
            <button
              className="btn-primary"
              onClick={() => {
                onSignOut();
                navigate("/login", { replace: true });
              }}
              type="button"
            >
              Sign out
            </button>
          </section>
        )}

        {status === "ready" && isAdmin && deviceSetupError && (
          <section className="space-y-4 text-center">
            <p className="text-sm text-red-600" role="alert">{deviceSetupError}</p>
            <button
              className="btn-primary"
              onClick={() => {
                markAdminDeviceSetupComplete(adminId)
                  .then(() => {
                    setDeviceSetupComplete(true);
                    setDeviceSetupError("");
                  })
                  .catch((setupError) => {
                    console.error("Could not save device setup:", setupError);
                    setDeviceSetupError("This device's administrator setup could not be saved.");
                  });
              }}
              type="button"
            >
              Retry device setup
            </button>
          </section>
        )}
      </main>
    </div>
  );
}
