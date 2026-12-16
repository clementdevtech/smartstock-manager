export const OLLAMA_BASE_URL = "http://127.0.0.1:11434";

async function requestOllama(path, options) {
  let response;
  try {
    response = await fetch(`${OLLAMA_BASE_URL}${path}`, options);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error(
        "Ollama is unavailable at 127.0.0.1:11434. If it is running, allow this app's origin in OLLAMA_ORIGINS.",
      );
    }
    throw error;
  }

  let payload;
  try {
    payload = await response.json();
  } catch (error) {
    throw new Error("Ollama returned an invalid response.", { cause: error });
  }
  if (!response.ok) {
    throw new Error(payload?.error || `Ollama request failed with status ${response.status}.`);
  }
  return payload;
}

export async function listOllamaModels() {
  const payload = await requestOllama("/api/tags", { method: "GET" });
  if (!Array.isArray(payload?.models)) {
    throw new Error("Ollama returned an invalid model list.");
  }
  return payload.models
    .map((item) => ({
      name: typeof item?.name === "string" ? item.name : item?.model,
      size: Number.isFinite(item?.size) ? item.size : null,
    }))
    .filter((item) => typeof item.name === "string" && item.name.length > 0);
}

export async function getOllamaModelCapabilities(model) {
  if (typeof model !== "string" || !model.trim()) {
    throw new Error("Select an installed Ollama model first.");
  }
  const payload = await requestOllama("/api/show", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
  const capabilities = Array.isArray(payload?.capabilities) ? payload.capabilities : [];
  const modelInfo = payload?.model_info && typeof payload.model_info === "object"
    ? payload.model_info
    : {};
  const visionMetadata = Object.keys(modelInfo).some((key) => /^(clip\.vision|vision\.)/i.test(key));
  return {
    supportsVision: capabilities.includes("vision") || visionMetadata,
    capabilities,
  };
}

export async function askOllamaAboutImage({ model, imageDataUrl, question }) {
  if (typeof question !== "string" || !question.trim() || question.length > 2000) {
    throw new Error("Enter a question of 1-2000 characters.");
  }
  const imageMatch = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(imageDataUrl || "");
  if (!imageMatch) {
    throw new Error("The scan must be a JPEG, PNG, or WebP image.");
  }

  const payload = await requestOllama("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [{
        role: "user",
        content: `Answer using only this image and the question. State uncertainty clearly.\nQuestion: ${question.trim()}`,
        images: [imageMatch[1].replace(/\s/g, "")],
      }],
    }),
  });
  const answer = payload?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) {
    throw new Error("The local Ollama model returned no answer.");
  }
  return answer.trim();
}
