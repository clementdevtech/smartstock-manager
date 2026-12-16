export const TRANSLATION_LANGUAGES = [
  { code: "eng", modelCode: "en", name: "English" },
  { code: "spa", modelCode: "es", name: "Spanish" },
  { code: "fra", modelCode: "fr", name: "French" },
  { code: "deu", modelCode: "de", name: "German" },
];

const TRANSFORMERS_CACHE_NAME = "smartstock-transformers-cache";
const TRANSLATION_CHUNK_LENGTH = 400;
const loadedPipelines = new Map();
const loadingPipelines = new Map();

function getLanguageModelCode(languageCode) {
  const language = TRANSLATION_LANGUAGES.find((item) =>
    item.code === languageCode || item.modelCode === languageCode);
  if (!language) throw new Error("The selected translation language is not supported.");
  return language.modelCode;
}

export function getTranslationModelId(sourceLanguage, targetLanguage) {
  const source = getLanguageModelCode(sourceLanguage);
  const target = getLanguageModelCode(targetLanguage);
  if (source === target) throw new Error("Choose different source and destination languages.");
  return `Xenova/opus-mt-${source}-${target}`;
}

function hasTranslationModelFiles(urls, modelId) {
  const modelPath = `/${modelId.toLowerCase()}/`;
  const paths = urls
    .map((url) => new URL(url).pathname.toLowerCase())
    .filter((pathname) => pathname.includes(modelPath));
  return paths.some((pathname) => pathname.endsWith("/config.json"))
    && paths.some((pathname) => pathname.endsWith("/tokenizer.json"))
    && paths.some((pathname) => pathname.includes("/onnx/") && pathname.endsWith(".onnx"));
}

export async function hasOfflineTranslationModel(sourceLanguage, targetLanguage) {
  const modelId = getTranslationModelId(sourceLanguage, targetLanguage);
  if (!globalThis.caches) {
    throw new Error("Persistent browser cache is unavailable; offline translation cannot be installed here.");
  }
  const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
  const requests = await cache.keys();
  return hasTranslationModelFiles(requests.map((request) => request.url), modelId);
}

export function splitTranslationText(text, maxLength = TRANSLATION_CHUNK_LENGTH) {
  if (!Number.isInteger(maxLength) || maxLength < 1) {
    throw new RangeError("Translation chunk length must be a positive integer.");
  }
  const segments = String(text).split(/(\n+)/);
  return segments.flatMap((segment) => {
    if (!segment || /^\n+$/.test(segment)) return segment ? [segment] : [];
    const words = segment.match(/\S+\s*/gu) || [];
    const chunks = [];
    let current = "";
    for (const word of words) {
      const cleanWord = word.trim();
      if (cleanWord.length > maxLength) {
        if (current) chunks.push(current);
        current = "";
        const characters = Array.from(cleanWord);
        for (let index = 0; index < characters.length; index += maxLength) {
          const wordChunk = characters.slice(index, index + maxLength).join("");
          if (index + maxLength < characters.length) chunks.push(wordChunk);
          else current = wordChunk;
        }
      } else if (current && current.length + cleanWord.length + 1 > maxLength) {
        chunks.push(current);
        current = cleanWord;
      } else {
        current = current ? `${current} ${cleanWord}` : cleanWord;
      }
    }
    if (current) chunks.push(current);
    return chunks;
  });
}

export function joinTranslatedChunks(chunks) {
  const output = [];
  let previousWasNewline = true;
  for (const chunk of chunks) {
    if (/^\n+$/.test(chunk)) {
      output.push(chunk);
      previousWasNewline = true;
      continue;
    }
    if (output.length && !previousWasNewline) output.push(" ");
    output.push(chunk.trim());
    previousWasNewline = false;
  }
  return output.join("");
}

async function loadTranslationPipeline(modelId, { allowDownload = false, onProgress } = {}) {
  if (loadedPipelines.has(modelId)) return loadedPipelines.get(modelId);
  if (loadingPipelines.has(modelId)) return loadingPipelines.get(modelId);

  const loading = (async () => {
    const [
      { env, pipeline },
      { default: onnxRuntimeFactoryUrl },
      { default: onnxRuntimeWasmUrl },
    ] = await Promise.all([
      import("@huggingface/transformers"),
      import("onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url"),
      import("onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url"),
    ]);
    env.useBrowserCache = true;
    env.cacheKey = TRANSFORMERS_CACHE_NAME;
    env.allowLocalModels = false;
    env.allowRemoteModels = allowDownload;
    env.hfToken = null;
    env.backends.onnx.wasm.wasmPaths = {
      mjs: onnxRuntimeFactoryUrl,
      wasm: onnxRuntimeWasmUrl,
    };

    let translator;
    try {
      translator = await pipeline("translation", modelId, {
        dtype: "q8",
        progress_callback: onProgress,
      });
    } finally {
      env.allowRemoteModels = false;
    }
    loadedPipelines.set(modelId, translator);
    return translator;
  })();
  loadingPipelines.set(modelId, loading);
  try {
    return await loading;
  } finally {
    loadingPipelines.delete(modelId);
  }
}

export async function installOfflineTranslationModel(sourceLanguage, targetLanguage, { onProgress } = {}) {
  const modelId = getTranslationModelId(sourceLanguage, targetLanguage);
  if (!globalThis.caches) {
    throw new Error("Persistent browser cache is unavailable; offline translation cannot be installed here.");
  }
  return loadTranslationPipeline(modelId, { allowDownload: true, onProgress });
}

export async function translateOffline(text, {
  sourceLanguage,
  targetLanguage,
  onProgress,
} = {}) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Extract or enter text before translating.");
  }
  const modelId = getTranslationModelId(sourceLanguage, targetLanguage);
  if (!await hasOfflineTranslationModel(sourceLanguage, targetLanguage)) {
    throw new Error(`The local ${sourceLanguage}-${targetLanguage} translation model is not installed.`);
  }
  const translator = await loadTranslationPipeline(modelId);
  const chunks = splitTranslationText(text);
  const translatedChunks = [];
  let translatedChunkCount = 0;
  const translatableChunkCount = chunks.filter((chunk) => !/^\n+$/.test(chunk)).length;

  for (const chunk of chunks) {
    if (/^\n+$/.test(chunk)) {
      translatedChunks.push(chunk);
      continue;
    }
    const result = await translator(chunk, { max_new_tokens: 512 });
    const translated = result?.[0]?.translation_text;
    if (typeof translated !== "string" || !translated.trim()) {
      throw new Error("The offline translation model returned no translated text.");
    }
    translatedChunks.push(translated);
    translatedChunkCount += 1;
    onProgress?.({
      status: "translating",
      progress: translatedChunkCount / translatableChunkCount,
    });
  }
  return joinTranslatedChunks(translatedChunks);
}
