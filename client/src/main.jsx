import React from "react";
import ReactDOM from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import App from "./App";
import AppRouter from "./router/AppRouter";
import "./index.css";

if (Capacitor.getPlatform() === "android") {
  document.documentElement.classList.add("android-native-insets");
}

if (
  import.meta.env.PROD
  && Capacitor.getPlatform() === "web"
  && "serviceWorker" in navigator
  && window.location.protocol !== "file:"
) {
  const appBaseUrl = new URL(import.meta.env.BASE_URL, `${window.location.origin}/`);
  navigator.serviceWorker.register(new URL("sw.js", appBaseUrl), {
    scope: appBaseUrl.pathname,
  }).catch((error) => {
    console.warn("The offline app shell could not be registered:", error);
  });
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <AppRouter>
      <App />
    </AppRouter>
  </React.StrictMode>
);
