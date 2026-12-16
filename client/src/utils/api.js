const configuredApiBase = import.meta.env.VITE_API_URL || "";
const isDesktop = window.electronAPI?.isDesktop === true;
const remoteApiBase = configuredApiBase.replace(/\/+$/, "");
const localApiBase = "http://127.0.0.1:3333";
export const API_MODE_KEY = "smartstock-api-mode";
export const OFFLINE_TOKEN_KEY = "smartstock-offline-token";
export const OFFLINE_SCANNER_ONLY_KEY = "smartstock-offline-scanner-only";

export const API_BASE = isDesktop
  ? remoteApiBase || localApiBase
  : remoteApiBase;

export async function getAuthToken() {
  if (!isDesktop) {
    return localStorage.getItem("token") || sessionStorage.getItem("token");
  }

  const sessionToken = sessionStorage.getItem("token");
  if (sessionToken) return sessionToken;

  const secureToken = await window.electronAPI?.loadAuthToken?.();
  if (secureToken) return secureToken;

  const legacyToken = localStorage.getItem("token");
  if (legacyToken && window.electronAPI?.saveAuthToken) {
    await window.electronAPI.saveAuthToken(legacyToken);
    localStorage.removeItem("token");
    return legacyToken;
  }
  if (legacyToken) {
    localStorage.removeItem("token");
    throw new Error("Secure desktop credential storage is unavailable.");
  }
  const offlineToken = await getDesktopOfflineSessionToken();
  if (offlineToken) localStorage.setItem(API_MODE_KEY, "local");
  return offlineToken;
}

export async function saveAuthToken(token, remember = true) {
  if (typeof token !== "string" || !token) {
    throw new TypeError("A valid authentication token is required.");
  }
  if (isDesktop && remember) {
    if (!window.electronAPI?.saveAuthToken) {
      throw new Error("Secure desktop credential storage is unavailable.");
    }
    await window.electronAPI.saveAuthToken(token);
    localStorage.removeItem("token");
    sessionStorage.removeItem("token");
    return;
  }
  if (isDesktop) await window.electronAPI?.clearAuthToken?.();
  if (remember) {
    localStorage.setItem("token", token);
    sessionStorage.removeItem("token");
  } else {
    sessionStorage.setItem("token", token);
    localStorage.removeItem("token");
  }
}

export async function clearAuthTokens() {
  localStorage.removeItem("token");
  sessionStorage.removeItem("token");
  localStorage.removeItem(OFFLINE_TOKEN_KEY);
  await window.electronAPI?.clearAuthToken?.();
  await window.electronAPI?.clearOfflineSessionToken?.();
}

async function getDesktopOfflineSessionToken() {
  if (!isDesktop) return null;
  const secureToken = await window.electronAPI?.loadOfflineSessionToken?.();
  if (secureToken) return secureToken;
  const legacyToken = localStorage.getItem(OFFLINE_TOKEN_KEY);
  if (!legacyToken) return null;
  if (!window.electronAPI?.saveOfflineSessionToken) {
    localStorage.removeItem(OFFLINE_TOKEN_KEY);
    throw new Error("Secure desktop offline credential storage is unavailable.");
  }
  await window.electronAPI.saveOfflineSessionToken(legacyToken);
  localStorage.removeItem(OFFLINE_TOKEN_KEY);
  return legacyToken;
}

function getApiBase() {
  if (!isDesktop || !remoteApiBase) return API_BASE;
  if (localStorage.getItem(API_MODE_KEY) === "local") return localApiBase;
  return remoteApiBase;
}

export const apiUrl = (url) => {
  const path = String(url).startsWith("/") ? url : `/${url}`;
  return `${getApiBase()}${path}`;
};

function isAuthenticationRequest(url) {
  return ["/api/auth/login", "/api/auth/register"].includes(url);
}

export async function cacheDesktopOfflineSession(credentials) {
  if (
    !isDesktop ||
    !remoteApiBase ||
    typeof credentials?.email !== "string" ||
    typeof credentials?.password !== "string"
  ) {
    return false;
  }

  try {
    const response = await fetch(`${localApiBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    });
    if (!response.ok) return;

    const result = await response.json();
    if (result.token && localStorage.getItem(API_MODE_KEY) === "hosted") {
      if (window.electronAPI?.saveOfflineSessionToken) {
        await window.electronAPI.saveOfflineSessionToken(result.token);
        localStorage.removeItem(OFFLINE_TOKEN_KEY);
      } else {
        throw new Error("Secure desktop offline credential storage is unavailable.");
      }
    }
    return Boolean(result.token);
  } catch (error) {
    console.warn("Local offline sign-in could not be cached:", error.message);
    return false;
  }
}

function createApiError(message, { status, code, cause } = {}) {
  const error = new Error(message, cause ? { cause } : undefined);
  if (status !== undefined) error.status = status;
  if (code) error.code = code;
  return error;
}

export const api = async (url, method = "GET", body) => {
  const requestPath = String(url).startsWith("/") ? url : `/${url}`;
  if (localStorage.getItem(OFFLINE_SCANNER_ONLY_KEY) === "true") {
    throw createApiError(
      "Only local scanner features are available in this offline session.",
      { code: "OFFLINE_SCANNER_ONLY" },
    );
  }
  const token = await getAuthToken();
  const primaryBase = getApiBase();
  let requestBase = primaryBase;
  let requestToken = token;
  let usingOfflineToken = false;
  let res;

  try {
    res = await fetch(`${requestBase}${requestPath}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(requestToken && { Authorization: `Bearer ${requestToken}` }),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    let fallbackBase = null;
    if (isDesktop && remoteApiBase && isAuthenticationRequest(requestPath)) {
      fallbackBase = primaryBase === localApiBase ? remoteApiBase : localApiBase;
    } else if (
      isDesktop &&
      remoteApiBase &&
      primaryBase === remoteApiBase
    ) {
      requestToken = await getDesktopOfflineSessionToken();
      if (requestToken) {
        fallbackBase = localApiBase;
        usingOfflineToken = true;
      }
    }

    if (!fallbackBase) {
      const message = isDesktop
        ? primaryBase === localApiBase
          ? "SmartStock's local service could not be reached. Restart the app and try again."
          : "SmartStock's hosted service could not be reached. Check your connection and try again."
        : "Server not found. Check your internet connection and try again.";
      throw createApiError(message, { code: "NETWORK_ERROR", cause: error });
    }

    requestBase = fallbackBase;
    try {
      res = await fetch(`${requestBase}${requestPath}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(requestToken && { Authorization: `Bearer ${requestToken}` }),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (fallbackError) {
      throw createApiError(
        "SmartStock's hosted service and local offline service could not be reached.",
        { code: "NETWORK_ERROR", cause: fallbackError },
      );
    }
  }

  const text = await res.text();
  let data = {};

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    const message = res.status >= 500
      ? "A server error occurred. Please try again later."
      : `Server returned an invalid response (${res.status}).`;
    throw createApiError(message, { status: res.status, code: "INVALID_RESPONSE" });
  }

  if (!res.ok) {
    const message = res.status === 503
      ? data.message || "Service temporarily unavailable. Please try again shortly."
      : res.status >= 500
        ? "A server error occurred. Please try again later."
        : data.message || "The request could not be completed.";
    throw createApiError(message, { status: res.status, code: "HTTP_ERROR" });
  }

  if (isDesktop && isAuthenticationRequest(requestPath)) {
    if (requestBase === remoteApiBase) {
      localStorage.removeItem(OFFLINE_TOKEN_KEY);
      await window.electronAPI?.clearOfflineSessionToken?.();
    }
    localStorage.setItem(
      API_MODE_KEY,
      requestBase === localApiBase ? "local" : "hosted",
    );
    if (
      requestBase === localApiBase &&
      requestToken &&
      usingOfflineToken
    ) {
      await saveAuthToken(requestToken, true);
      await window.electronAPI?.clearOfflineSessionToken?.();
    }
  } else if (
    isDesktop &&
    requestBase === localApiBase &&
    requestToken &&
    usingOfflineToken
  ) {
    localStorage.setItem(API_MODE_KEY, "local");
    await saveAuthToken(requestToken, true);
    await window.electronAPI?.clearOfflineSessionToken?.();
  }

  return data;
};

export async function downloadApiFile(url) {
  const requestPath = String(url).startsWith("/") ? url : `/${url}`;
  if (localStorage.getItem(OFFLINE_SCANNER_ONLY_KEY) === "true") {
    throw createApiError(
      "Only local scanner features are available in this offline session.",
      { code: "OFFLINE_SCANNER_ONLY" },
    );
  }

  const primaryBase = getApiBase();
  let requestBase = primaryBase;
  let requestToken = await getAuthToken();
  let usingOfflineToken = false;
  let response;
  try {
    response = await fetch(`${requestBase}${requestPath}`, {
      headers: requestToken ? { Authorization: `Bearer ${requestToken}` } : {},
    });
  } catch (error) {
    if (!isDesktop || !remoteApiBase || primaryBase !== remoteApiBase) {
      throw createApiError(
        isDesktop
          ? "SmartStock's local service could not be reached. Restart the app and try again."
          : "Server not found. Check your internet connection and try again.",
        { code: "NETWORK_ERROR", cause: error },
      );
    }

    requestToken = await getDesktopOfflineSessionToken();
    if (!requestToken) {
      throw createApiError(
        "SmartStock's hosted service could not be reached. Check your connection and try again.",
        { code: "NETWORK_ERROR", cause: error },
      );
    }
    requestBase = localApiBase;
    usingOfflineToken = true;
    try {
      response = await fetch(`${requestBase}${requestPath}`, {
        headers: { Authorization: `Bearer ${requestToken}` },
      });
    } catch (fallbackError) {
      throw createApiError(
        "SmartStock's hosted service and local offline service could not be reached.",
        { code: "NETWORK_ERROR", cause: fallbackError },
      );
    }
  }

  if (!response.ok) {
    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw createApiError(
        response.status >= 500
          ? "A server error occurred. Please try again later."
          : `Server returned an invalid response (${response.status}).`,
        { status: response.status, code: "INVALID_RESPONSE" },
      );
    }
    throw createApiError(
      response.status === 503
        ? data.message || "Service temporarily unavailable. Please try again shortly."
        : response.status >= 500
          ? "A server error occurred. Please try again later."
          : data.message || "The request could not be completed.",
      { status: response.status, code: "HTTP_ERROR" },
    );
  }

  if (usingOfflineToken) {
    localStorage.setItem(API_MODE_KEY, "local");
    await saveAuthToken(requestToken, true);
    await window.electronAPI?.clearOfflineSessionToken?.();
  }

  const disposition = response.headers.get("content-disposition") || "";
  const filenameMatch = disposition.match(/filename="?([^";]+)"?/i);
  const filename = filenameMatch?.[1]?.replace(/[\\/]/g, "") || "smartstock-export";
  return { blob: await response.blob(), filename };
}

export const sendScan = async (code,data={}) => {

  try{

    await fetch(apiUrl("/api/scans"),{
      method:"POST",
      headers:{
        "Content-Type":"application/json"
      },
      body:JSON.stringify({
        code,
        ...data
      })
    });

  }catch(e){
    console.error("API error",e);
  }

};