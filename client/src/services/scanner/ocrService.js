export const OCR_LANGUAGES = ["eng", "spa", "fra", "deu"];

const LANGUAGE_DATA_BASE_URL =
  "https://cdn.jsdelivr.net/npm/@tesseract.js-data/{language}/4.0.0_best_int/{language}.traineddata.gz";
const DATABASE_NAME = "smartstock-scanner-ocr";
const OBJECT_STORE_NAME = "language-data";
const MAX_LANGUAGE_DATA_BYTES = 50 * 1024 * 1024;
let openCvModulePromise = null;

function assertSupportedLanguage(language) {
  if (!OCR_LANGUAGES.includes(language)) {
    throw new Error("The selected OCR language is not supported.");
  }
}

export function getOcrLanguageModelUrl(language) {
  assertSupportedLanguage(language);
  return LANGUAGE_DATA_BASE_URL.replaceAll("{language}", encodeURIComponent(language));
}

function openLanguageDatabase() {
  if (!globalThis.indexedDB) {
    return Promise.reject(new Error("Local OCR storage is not available in this browser."));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(OBJECT_STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error("Could not open local OCR storage."));
  });
}

async function readLanguageData(language) {
  assertSupportedLanguage(language);
  const database = await openLanguageDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(OBJECT_STORE_NAME, "readonly");
    const request = transaction.objectStore(OBJECT_STORE_NAME).get(language);
    request.onsuccess = () => {
      database.close();
      resolve(request.result || null);
    };
    request.onerror = () => {
      database.close();
      reject(new Error("Could not read the local OCR language model."));
    };
  });
}

async function writeLanguageData(language, data) {
  const database = await openLanguageDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(OBJECT_STORE_NAME, "readwrite");
    transaction.objectStore(OBJECT_STORE_NAME).put(data, language);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(new Error("Could not save the OCR language model locally."));
    };
    transaction.onabort = () => {
      database.close();
      reject(new Error("Saving the OCR language model was interrupted."));
    };
  });
}

export async function hasOcrLanguage(language) {
  return Boolean(await readLanguageData(language));
}

export async function downloadOcrLanguage(language, { onProgress, fetchImpl = fetch } = {}) {
  assertSupportedLanguage(language);
  if (!globalThis.navigator?.onLine) {
    throw new Error("Connect to the internet to download this OCR language model.");
  }

  const url = getOcrLanguageModelUrl(language);
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`OCR language download failed (${response.status}).`);
  }

  const contentLength = Number(response.headers.get("content-length")) || 0;
  if (contentLength > MAX_LANGUAGE_DATA_BYTES) {
    throw new Error("The OCR language model exceeds the 50 MB safety limit.");
  }

  let data;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_LANGUAGE_DATA_BYTES) {
        await reader.cancel();
        throw new Error("The OCR language model exceeds the 50 MB safety limit.");
      }
      chunks.push(value);
      onProgress?.(contentLength ? received / contentLength : null);
    }
    data = new Uint8Array(received);
    let offset = 0;
    chunks.forEach((chunk) => {
      data.set(chunk, offset);
      offset += chunk.byteLength;
    });
  } else {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > MAX_LANGUAGE_DATA_BYTES) {
      throw new Error("The OCR language model exceeds the 50 MB safety limit.");
    }
    data = new Uint8Array(buffer);
    onProgress?.(1);
  }

  if (data.length < 2 || data[0] !== 0x1f || data[1] !== 0x8b) {
    throw new Error("The downloaded OCR language model is invalid.");
  }
  await writeLanguageData(language, data);
  onProgress?.(1);
}

export function calculateOtsuThreshold(histogram, pixelCount) {
  let total = 0;
  for (let value = 0; value < histogram.length; value += 1) {
    total += value * histogram[value];
  }

  let backgroundWeight = 0;
  let backgroundSum = 0;
  let maximumVariance = 0;
  let threshold = 127;
  for (let value = 0; value < histogram.length; value += 1) {
    backgroundWeight += histogram[value];
    if (!backgroundWeight) continue;
    const foregroundWeight = pixelCount - backgroundWeight;
    if (!foregroundWeight) break;
    backgroundSum += value * histogram[value];
    const backgroundMean = backgroundSum / backgroundWeight;
    const foregroundMean = (total - backgroundSum) / foregroundWeight;
    const variance = backgroundWeight * foregroundWeight *
      (backgroundMean - foregroundMean) ** 2;
    if (variance > maximumVariance) {
      maximumVariance = variance;
      threshold = value;
    }
  }
  return threshold;
}

async function loadOpenCv() {
  if (!openCvModulePromise) {
    openCvModulePromise = (async () => {
      const { default: cvModule } = await import("@techstark/opencv-js");
      if (cvModule instanceof Promise) return cvModule;
      if (cvModule.Mat) return cvModule;
      return new Promise((resolve, reject) => {
        cvModule.onRuntimeInitialized = () => resolve(cvModule);
        cvModule.onAbort = (reason) => reject(new Error(String(reason || "OpenCV.js failed to initialize.")));
      });
    })().catch((error) => {
      openCvModulePromise = null;
      throw error;
    });
  }
  return openCvModulePromise;
}

function findDocumentCorners(cv, source) {
  const gray = new cv.Mat();
  const blurred = new cv.Mat();
  const edges = new cv.Mat();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  let bestPoints = null;
  let bestArea = source.cols * source.rows * 0.15;

  try {
    cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.Canny(blurred, edges, 60, 180);
    cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

    for (let index = 0; index < contours.size(); index += 1) {
      const contour = contours.get(index);
      const approximation = new cv.Mat();
      try {
        const area = cv.contourArea(contour);
        if (area <= bestArea) continue;
        const perimeter = cv.arcLength(contour, true);
        cv.approxPolyDP(contour, approximation, perimeter * 0.02, true);
        if (approximation.rows !== 4 || !cv.isContourConvex(approximation)) continue;
        const values = Array.from(approximation.data32S);
        if (values.length < 8) continue;
        bestPoints = [
          [values[0], values[1]],
          [values[2], values[3]],
          [values[4], values[5]],
          [values[6], values[7]],
        ];
        bestArea = area;
      } finally {
        approximation.delete();
        contour.delete();
      }
    }
  } finally {
    gray.delete();
    blurred.delete();
    edges.delete();
    contours.delete();
    hierarchy.delete();
  }

  if (!bestPoints) return null;
  const bySum = [...bestPoints].sort((left, right) =>
    left[0] + left[1] - right[0] - right[1]);
  const byDifference = [...bestPoints].sort((left, right) =>
    left[1] - left[0] - (right[1] - right[0]));
  const corners = [
    bySum[0],
    byDifference[0],
    bySum[3],
    byDifference[3],
  ];
  return new Set(corners.map(([x, y]) => `${x},${y}`)).size === 4 ? corners : null;
}

function applyOpenCvPreprocessing(cv, canvas, documentMode) {
  const source = cv.imread(canvas);
  let corrected = null;
  let gray = null;
  let denoised = null;
  let enhanced = null;
  let binary = null;
  let transform = null;
  let sourceCorners = null;
  let targetCorners = null;
  let documentDetected = false;

  try {
    let working = source;
    if (documentMode) {
      const corners = findDocumentCorners(cv, source);
      if (corners) {
        const [topLeft, topRight, bottomRight, bottomLeft] = corners;
        const width = Math.max(
          Math.hypot(bottomRight[0] - bottomLeft[0], bottomRight[1] - bottomLeft[1]),
          Math.hypot(topRight[0] - topLeft[0], topRight[1] - topLeft[1]),
        );
        const height = Math.max(
          Math.hypot(topRight[0] - bottomRight[0], topRight[1] - bottomRight[1]),
          Math.hypot(topLeft[0] - bottomLeft[0], topLeft[1] - bottomLeft[1]),
        );
        if (width >= 100 && height >= 100) {
          corrected = new cv.Mat();
          sourceCorners = cv.matFromArray(4, 1, cv.CV_32FC2, corners.flat());
          targetCorners = cv.matFromArray(4, 1, cv.CV_32FC2, [
            0, 0,
            Math.round(width) - 1, 0,
            Math.round(width) - 1, Math.round(height) - 1,
            0, Math.round(height) - 1,
          ]);
          transform = cv.getPerspectiveTransform(sourceCorners, targetCorners);
          cv.warpPerspective(
            source,
            corrected,
            transform,
            new cv.Size(Math.round(width), Math.round(height)),
            cv.INTER_CUBIC,
            cv.BORDER_REPLICATE,
          );
          working = corrected;
          documentDetected = true;
        }
      }
    }

    gray = new cv.Mat();
    denoised = new cv.Mat();
    enhanced = new cv.Mat();
    cv.cvtColor(working, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, denoised, new cv.Size(3, 3), 0);
    cv.addWeighted(gray, 1.25, denoised, -0.25, 0, enhanced);

    let output = enhanced;
    if (documentMode) {
      binary = new cv.Mat();
      cv.threshold(enhanced, binary, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
      output = binary;
    } else {
      const rgba = new cv.Mat();
      cv.cvtColor(enhanced, rgba, cv.COLOR_GRAY2RGBA);
      output = rgba;
    }

    canvas.width = working.cols;
    canvas.height = working.rows;
    cv.imshow(canvas, output);
    if (!documentMode) output.delete();
    return {
      dataUrl: canvas.toDataURL("image/png"),
      width: canvas.width,
      height: canvas.height,
      preprocessor: "OpenCV.js",
      documentDetected,
    };
  } finally {
    source.delete();
    corrected?.delete();
    gray?.delete();
    denoised?.delete();
    enhanced?.delete();
    binary?.delete();
    transform?.delete();
    sourceCorners?.delete();
    targetCorners?.delete();
  }
}

function preprocessWithCanvas(canvas, context, documentMode) {
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const histogram = documentMode ? new Uint32Array(256) : null;
  const pixelCount = pixels.data.length / 4;

  for (let index = 0; index < pixels.data.length; index += 4) {
    const luminance = Math.max(0, Math.min(255,
      (pixels.data[index] * 0.299 +
        pixels.data[index + 1] * 0.587 +
        pixels.data[index + 2] * 0.114 - 128) * 1.15 + 128));
    const gray = Math.round(luminance);
    pixels.data[index] = gray;
    pixels.data[index + 1] = gray;
    pixels.data[index + 2] = gray;
    if (histogram) histogram[gray] += 1;
  }

  if (documentMode) {
    const threshold = calculateOtsuThreshold(histogram, pixelCount);
    for (let index = 0; index < pixels.data.length; index += 4) {
      const value = pixels.data[index] >= threshold ? 255 : 0;
      pixels.data[index] = value;
      pixels.data[index + 1] = value;
      pixels.data[index + 2] = value;
    }
  }
  context.putImageData(pixels, 0, 0);
  return {
    dataUrl: canvas.toDataURL("image/png"),
    width: canvas.width,
    height: canvas.height,
    preprocessor: "Canvas fallback",
    documentDetected: false,
  };
}

function preprocessImage(dataUrl, { maxWidth = 2400, document: documentMode = false } = {}) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = async () => {
      try {
        const scale = Math.min(1, maxWidth / image.naturalWidth);
        const canvas = globalThis.document.createElement("canvas");
        canvas.width = Math.round(image.naturalWidth * scale);
        canvas.height = Math.round(image.naturalHeight * scale);
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Image preprocessing is not supported.");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        try {
          const cv = await loadOpenCv();
          resolve(applyOpenCvPreprocessing(cv, canvas, documentMode));
        } catch (openCvError) {
          console.warn("OpenCV.js preprocessing unavailable; using Canvas fallback.", openCvError);
          resolve({
            ...preprocessWithCanvas(canvas, context, documentMode),
            warning: openCvError?.message || "OpenCV.js could not initialize.",
          });
        }
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => reject(new Error("Could not prepare the image."));
    image.src = dataUrl;
  });
}

export async function prepareImageForOcr(dataUrl, options = {}) {
  return preprocessImage(dataUrl, options);
}

export async function prepareDocumentImage(dataUrl) {
  return preprocessImage(dataUrl, { document: true });
}

export async function recognizeText(dataUrl, language = "eng", onProgress) {
  const languageData = await readLanguageData(language);
  if (!languageData) {
    throw new Error(`The ${language} OCR model is not installed. Download it once to use OCR offline.`);
  }

  const { createWorker } = await import("tesseract.js");
  const assetsDirectory = new URL(
    "scanner-assets/tesseract/",
    globalThis.document.baseURI,
  ).href;
  const localLanguagePath = new URL(
    "scanner-assets/tesseract-data/",
    globalThis.document.baseURI,
  ).href;
  const workerUrl = `${assetsDirectory}worker.min.js`;
  const workerSource = `
    const originalFetch = self.fetch.bind(self);
    const readLanguage = () => new Promise((resolve, reject) => {
      const request = indexedDB.open("${DATABASE_NAME}", 1);
      request.onerror = () => reject(new Error("Could not open local OCR storage."));
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction("${OBJECT_STORE_NAME}", "readonly");
        const read = transaction.objectStore("${OBJECT_STORE_NAME}").get("${language}");
        read.onsuccess = () => {
          database.close();
          resolve(read.result || null);
        };
        read.onerror = () => {
          database.close();
          reject(new Error("Could not read the local OCR language model."));
        };
      };
    });
    self.fetch = async (input, options) => {
      const requestUrl = typeof input === "string" ? input : input.url;
      if (new URL(requestUrl, self.location.href).pathname.endsWith("/${language}.traineddata.gz")) {
        const data = await readLanguage();
        return data
          ? new Response(data, { headers: { "Content-Type": "application/gzip" } })
          : new Response("Local OCR language data was not found.", { status: 404 });
      }
      return originalFetch(input, options);
    };
    importScripts(${JSON.stringify(workerUrl)});
  `;
  const localWorkerUrl = URL.createObjectURL(
    new Blob([workerSource], { type: "application/javascript" }),
  );
  let worker;
  try {
    worker = await createWorker(
      language,
      undefined,
      {
        workerPath: localWorkerUrl,
        corePath: `${assetsDirectory}tesseract-core-simd-lstm.wasm.js`,
        langPath: localLanguagePath,
        cacheMethod: "none",
        gzip: true,
        workerBlobURL: false,
        logger: (message) => onProgress?.(message),
      },
    );
  } finally {
    URL.revokeObjectURL(localWorkerUrl);
  }
  try {
    const prepared = await prepareImageForOcr(dataUrl);
    const result = await worker.recognize(prepared.dataUrl);
    const text = String(result?.data?.text || "").trim();
    const confidence = Number.isFinite(result?.data?.confidence)
      ? result.data.confidence
      : null;
    return {
      text,
      confidence,
      preprocessor: prepared.preprocessor,
      preprocessingWarning: prepared.warning || "",
    };
  } finally {
    await worker.terminate();
  }
}
