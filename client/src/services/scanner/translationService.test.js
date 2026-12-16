import test from "node:test";
import assert from "node:assert/strict";
import {
  getTranslationModelId,
  hasOfflineTranslationModel,
  joinTranslatedChunks,
  splitTranslationText,
  translateOffline,
} from "./translationService.js";

async function withTranslationCache(urls, callback) {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: {
      async open(name) {
        assert.equal(name, "smartstock-transformers-cache");
        return {
          async keys() {
            return urls.map((url) => ({ url }));
          },
        };
      },
    },
  });
  try {
    return await callback();
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, "caches", originalDescriptor);
    } else {
      delete globalThis.caches;
    }
  }
}

test("offline translation selects the installed pair-specific model", () => {
  assert.equal(getTranslationModelId("eng", "spa"), "Xenova/opus-mt-en-es");
  assert.equal(getTranslationModelId("fr", "de"), "Xenova/opus-mt-fr-de");
});

test("offline translation rejects unsupported and identical language pairs", () => {
  assert.throws(() => getTranslationModelId("eng", "ara"), /not supported/);
  assert.throws(() => getTranslationModelId("deu", "de"), /different/);
});

test("translation chunks preserve line breaks and stay within the configured length", () => {
  const chunks = splitTranslationText(`First paragraph ${"word ".repeat(120)}\n\nSecond line`, 80);
  assert.ok(chunks.every((chunk) => chunk.length <= 80));
  assert.ok(chunks.includes("\n\n"));
  assert.equal(chunks.at(-1), "Second line");
});

test("translation chunking safely splits overlong words by Unicode characters", () => {
  const chunks = splitTranslationText("😀".repeat(12), 5);
  assert.deepEqual(chunks, ["😀😀😀😀😀", "😀😀😀😀😀", "😀😀"]);
});

test("translation chunking flushes preceding text before splitting an overlong word", () => {
  const chunks = splitTranslationText(`lead ${"x".repeat(12)}`, 5);
  assert.deepEqual(chunks, ["lead", "xxxxx", "xxxxx", "xx"]);
});

test("translated chunks keep spaces within lines and preserve newline boundaries", () => {
  assert.equal(
    joinTranslatedChunks(["first", "part", "\n\n", "second", "part"]),
    "first part\n\nsecond part",
  );
});

test("offline model availability reads required files from the local browser cache", async () => {
  const modelRoot = "https://huggingface.co/Xenova/opus-mt-en-es/resolve/main";
  const available = await withTranslationCache([
    `${modelRoot}/config.json`,
    `${modelRoot}/tokenizer.json`,
    `${modelRoot}/onnx/encoder_model_quantized.onnx`,
  ], () => hasOfflineTranslationModel("eng", "spa"));

  assert.equal(available, true);
});

test("translation refuses a missing offline model before making network requests", async () => {
  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("Unexpected network request");
  };
  try {
    await withTranslationCache([], () => assert.rejects(
      translateOffline("Hello", { sourceLanguage: "eng", targetLanguage: "spa" }),
      /translation model is not installed/,
    ));
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
