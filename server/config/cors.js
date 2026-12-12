"use strict";

const CAPACITOR_ORIGINS = new Set(["capacitor://localhost", "https://localhost"]);

function createCorsOptions({
  isElectron = false,
  clientOrigin = process.env.CLIENT_ORIGIN,
} = {}) {
  const defaultOrigin = isElectron
    ? "http://localhost:5173"
    : "https://smartstock-manager.pages.dev";
  const configuredOrigins = new Set([
    defaultOrigin,
    ...String(clientOrigin || "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  ]);

  return {
    origin(origin, callback) {
      if (
        !origin ||
        configuredOrigins.has(origin) ||
        CAPACITOR_ORIGINS.has(origin) ||
        (isElectron && origin === "null")
      ) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Authorization", "Content-Type"],
  };
}

module.exports = createCorsOptions;
