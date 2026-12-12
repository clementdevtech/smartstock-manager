const configuredApiBase = import.meta.env.VITE_API_URL || "";
const isDesktop = window.electronAPI?.isDesktop === true;
const remoteApiBase = configuredApiBase.replace(/\/+$/, "");
const localApiBase = "http://127.0.0.1:3333";
export const API_MODE_KEY = "smartstock-api-mode";
export const OFFLINE_TOKEN_KEY = "smartstock-offline-token";

export const API_BASE = isDesktop
  ? remoteApiBase || localApiBase
  : remoteApiBase;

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
    return;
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
      localStorage.setItem(OFFLINE_TOKEN_KEY, result.token);
    }
  } catch (error) {
    console.warn("Local offline sign-in could not be cached:", error.message);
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
  const token =
    localStorage.getItem("token") || sessionStorage.getItem("token");
  const primaryBase = getApiBase();
  let requestBase = primaryBase;
  let requestToken = token;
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
      primaryBase === remoteApiBase &&
      ["GET", "HEAD"].includes(method.toUpperCase())
    ) {
      requestToken = localStorage.getItem(OFFLINE_TOKEN_KEY);
      if (requestToken) fallbackBase = localApiBase;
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
    }
    localStorage.setItem(
      API_MODE_KEY,
      requestBase === localApiBase ? "local" : "hosted",
    );
    if (
      requestBase === localApiBase &&
      requestToken &&
      requestToken === localStorage.getItem(OFFLINE_TOKEN_KEY)
    ) {
      localStorage.setItem("token", requestToken);
      sessionStorage.removeItem("token");
    }
  } else if (
    isDesktop &&
    requestBase === localApiBase &&
    requestToken &&
    requestToken === localStorage.getItem(OFFLINE_TOKEN_KEY)
  ) {
    localStorage.setItem(API_MODE_KEY, "local");
    localStorage.setItem("token", requestToken);
    sessionStorage.removeItem("token");
  }

  return data;
};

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