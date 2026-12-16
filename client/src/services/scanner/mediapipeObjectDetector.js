const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite";
const MODEL_CACHE_NAME = "smartstock-mediapipe-models";
const MAX_MODEL_BYTES = 20 * 1024 * 1024;
let detectorPromise = null;
let detectorObjectUrl = null;
let lastVideoTimestamp = 0;

export function getMediaPipeObjectModelUrl() {
  return MODEL_URL;
}

export function isValidMediaPipeObjectModel(bytes) {
  return bytes instanceof Uint8Array &&
    bytes.length >= 8 &&
    String.fromCharCode(...bytes.slice(4, 8)) === "TFL3";
}

async function getModelCache() {
  if (!globalThis.caches) {
    throw new Error("Persistent model storage is not available in this browser.");
  }
  return caches.open(MODEL_CACHE_NAME);
}

export async function hasMediaPipeObjectModel() {
  const cache = await getModelCache();
  return Boolean(await cache.match(MODEL_URL));
}

export async function installMediaPipeObjectModel({
  onProgress,
  fetchImpl = fetch,
} = {}) {
  if (!globalThis.navigator?.onLine) {
    throw new Error("Connect to the internet to download the local MediaPipe model.");
  }
  const response = await fetchImpl(MODEL_URL);
  if (!response.ok) throw new Error(`MediaPipe model download failed (${response.status}).`);

  const contentLength = Number(response.headers.get("content-length")) || 0;
  if (contentLength > MAX_MODEL_BYTES) {
    throw new Error("The MediaPipe model exceeds the 20 MB safety limit.");
  }

  let bytes;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_MODEL_BYTES) {
        await reader.cancel();
        throw new Error("The MediaPipe model exceeds the 20 MB safety limit.");
      }
      chunks.push(value);
      onProgress?.(contentLength ? received / contentLength : null);
    }
    bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > MAX_MODEL_BYTES) {
      throw new Error("The MediaPipe model exceeds the 20 MB safety limit.");
    }
    onProgress?.(1);
  }

  if (!isValidMediaPipeObjectModel(bytes)) {
    throw new Error("The downloaded MediaPipe model is invalid.");
  }
  const cache = await getModelCache();
  await cache.put(MODEL_URL, new Response(bytes, {
    headers: { "Content-Type": "application/octet-stream" },
  }));
  detectorPromise = null;
  onProgress?.(1);
}

async function loadDetector() {
  if (detectorPromise) return detectorPromise;
  detectorPromise = (async () => {
    const cache = await getModelCache();
    const cachedModel = await cache.match(MODEL_URL);
    if (!cachedModel) {
      throw new Error("The local MediaPipe object model is not installed.");
    }
    const modelBlob = await cachedModel.blob();
    detectorObjectUrl = URL.createObjectURL(modelBlob);
    const { FilesetResolver, ObjectDetector } = await import("@mediapipe/tasks-vision");
    const wasmBase = new URL(
      "scanner-assets/mediapipe/wasm/",
      globalThis.document.baseURI,
    ).href;
    const vision = await FilesetResolver.forVisionTasks(wasmBase);
    const options = {
      baseOptions: { modelAssetPath: detectorObjectUrl },
      runningMode: "VIDEO",
      maxResults: 5,
      scoreThreshold: 0.6,
    };

    try {
      return await ObjectDetector.createFromOptions(vision, {
        ...options,
        baseOptions: { ...options.baseOptions, delegate: "GPU" },
      });
    } catch (gpuError) {
      try {
        return await ObjectDetector.createFromOptions(vision, options);
      } catch (cpuError) {
        throw new AggregateError(
          [gpuError, cpuError],
          "MediaPipe object detection could not start on GPU or CPU.",
        );
      }
    }
  })().catch((error) => {
    if (detectorObjectUrl) URL.revokeObjectURL(detectorObjectUrl);
    detectorObjectUrl = null;
    detectorPromise = null;
    throw error;
  });
  return detectorPromise;
}

export async function detectObjectsWithMediaPipe(image) {
  if (!image) throw new Error("Capture or upload an image first.");
  const detector = await loadDetector();
  const timestamp = Math.max(Date.now(), lastVideoTimestamp + 1);
  lastVideoTimestamp = timestamp;
  const result = detector.detectForVideo(image, timestamp);
  const objects = (result.detections || [])
    .map((detection) => {
      const category = detection.categories?.[0];
      const box = detection.boundingBox;
      if (!category || !box || !Number.isFinite(category.score)) return null;
      return {
        name: category.categoryName || category.displayName || "Object",
        confidence: category.score,
        bbox: [box.originX, box.originY, box.width, box.height],
      };
    })
    .filter(Boolean)
    .sort((left, right) => right.confidence - left.confidence);

  return {
    objects,
    summary: objects.length
      ? `MediaPipe locally detected ${objects.length} possible object${objects.length === 1 ? "" : "s"}.`
      : "MediaPipe did not find a confident object match.",
  };
}

export function closeMediaPipeObjectDetector() {
  if (!detectorPromise) return;
  void detectorPromise.then((detector) => detector.close());
  detectorPromise = null;
  if (detectorObjectUrl) URL.revokeObjectURL(detectorObjectUrl);
  detectorObjectUrl = null;
}
