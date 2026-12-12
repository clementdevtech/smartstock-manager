import React from "react";
import ReactDOM from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import App from "./App";
import AppRouter from "./router/AppRouter";
import "./index.css";

if (Capacitor.getPlatform() === "android") {
  document.documentElement.classList.add("android-native-insets");
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <AppRouter>
      <App />
    </AppRouter>
  </React.StrictMode>
);
