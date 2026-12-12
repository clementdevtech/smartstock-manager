import { api, API_BASE } from "../utils/api";

export const getPublicAuthExperience = () =>
  api("/api/public/auth-experience", "GET");

export const getAdminAuthExperience = () =>
  api("/api/super-admin/auth-experience", "GET");

export const saveAuthExperience = (content) =>
  api("/api/super-admin/auth-experience", "PUT", content);

export const uploadAuthExperienceMedia = async (file) => {
  const form = new FormData();
  form.append("file", file);
  return requestMedia("/api/super-admin/auth-experience/media", {
    method: "POST",
    body: form,
  });
};

export const removeAuthExperienceMedia = () =>
  requestMedia("/api/super-admin/auth-experience/media", { method: "DELETE" });

async function requestMedia(path, options) {
  const token = localStorage.getItem("token") || sessionStorage.getItem("token");
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new Error("SmartStock server is unreachable. The media change was not saved.");
  }

  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Server returned an invalid response (${response.status})`);
  }
  if (!response.ok) throw new Error(data.message || "Could not update authentication media");
  return data;
}
