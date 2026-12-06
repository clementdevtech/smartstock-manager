const configuredApiBase = import.meta.env.VITE_API_URL || "";
export const API_BASE = window.electronAPI?.isDesktop
  ? "http://127.0.0.1:3333"
  : configuredApiBase.replace(/\/+$/, "");

export const apiUrl = (url) =>
  `${API_BASE}${String(url).startsWith("/") ? url : `/${url}`}`;

function createApiError(message, { status, code, cause } = {}) {
  const error = new Error(message, cause ? { cause } : undefined);
  if (status !== undefined) error.status = status;
  if (code) error.code = code;
  return error;
}

export const api = async (url, method = "GET", body) => {
  const token =
    localStorage.getItem("token") || sessionStorage.getItem("token");

  let res;

  // 🌐 NETWORK CHECK
  try {
    res = await fetch(apiUrl(url), {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    const message = window.electronAPI?.isDesktop
      ? "SmartStock's local server could not be reached. Restart the app and try again."
      : "Server not found. Check your internet connection and try again.";
    throw createApiError(message, { code: "NETWORK_ERROR", cause: error });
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