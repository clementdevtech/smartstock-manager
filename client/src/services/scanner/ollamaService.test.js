import test from "node:test";
import assert from "node:assert/strict";
import {
  OLLAMA_BASE_URL,
  askOllamaAboutImage,
  getOllamaModelCapabilities,
  listOllamaModels,
} from "./ollamaService.js";

test("Ollama discovery calls only the local service and lists installed models", async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl;
  globalThis.fetch = async (url) => {
    requestUrl = url;
    return new Response(JSON.stringify({ models: [{ name: "llava:latest", size: 1024 }] }));
  };
  try {
    assert.deepEqual(await listOllamaModels(), [{ name: "llava:latest", size: 1024 }]);
    assert.equal(requestUrl, `${OLLAMA_BASE_URL}/api/tags`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Ollama model capabilities report vision support from local metadata", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ capabilities: ["completion", "vision"] }));
  try {
    assert.equal((await getOllamaModelCapabilities("llava:latest")).supportsVision, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("image questions send raw image data only to the local Ollama chat endpoint", async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl;
  let requestBody;
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestBody = JSON.parse(options.body);
    return new Response(JSON.stringify({ message: { content: "A mug." } }));
  };
  try {
    const answer = await askOllamaAboutImage({
      model: "llava:latest",
      imageDataUrl: "data:image/png;base64,UE5H",
      question: "What is this?",
    });
    assert.equal(answer, "A mug.");
    assert.equal(requestUrl, `${OLLAMA_BASE_URL}/api/chat`);
    assert.deepEqual(requestBody.messages[0].images, ["UE5H"]);
    assert.equal(requestBody.stream, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Ollama image questions reject invalid data before making a request", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("A request should not be made.");
  };
  try {
    await assert.rejects(
      askOllamaAboutImage({ model: "llava", imageDataUrl: "https://example.com/image.jpg", question: "Identify this" }),
      /JPEG, PNG, or WebP/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
