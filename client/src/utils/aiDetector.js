import * as tf from "@tensorflow/tfjs";
import "@tensorflow/tfjs-backend-webgl";
import "@tensorflow/tfjs-backend-wasm";
import { setWasmPaths } from "@tensorflow/tfjs-backend-wasm";

import * as coco from "@tensorflow-models/coco-ssd";

let model = null;
let backendUsed = null;
let lastRun = 0;
const LOCAL_MODEL_URL = "indexeddb://smartstock-scanner/coco-ssd-lite-v1";
const DOWNLOAD_MODEL_URL =
  "https://storage.googleapis.com/tfjs-models/savedmodel/ssdlite_mobilenet_v2/model.json";

/* ============================================
   CONFIGURE WASM PATH (VITE / ELECTRON SAFE)
============================================ */

setWasmPaths(new URL("wasm/", document.baseURI).href);

/* ============================================
   SMART BACKEND SELECTION
============================================ */

async function selectBackend() {

  const preferedBackends = ["webgl", "wasm", "cpu"];

  for (const backend of preferedBackends) {

    try {

      await tf.setBackend(backend);
      await tf.ready();

      backendUsed = backend;
      console.log("AI backend selected:", backend);

      if (backend === "webgl") {
        tf.env().set("WEBGL_FORCE_F16_TEXTURES", true);
        tf.env().set("WEBGL_PACK", true);
        tf.env().set("WEBGL_RENDER_FLOAT32_CAPABLE", true);
      }

      return backend;

    } catch (err) {

      console.warn(`Backend ${backend} failed`, err);

    }

  }

  // Final fallback
  await tf.setBackend("cpu");
  await tf.ready();

  backendUsed = "cpu";
  console.log("AI backend forced to CPU");

  return "cpu";
}

/* ============================================
   LOAD DETECTOR
============================================ */

export const hasAIDetectorModel = async () => {
  const storedModels = await tf.io.listModels();
  return Boolean(storedModels[LOCAL_MODEL_URL]);
};

export const loadAIDetector = async ({ allowDownload = false, onProgress } = {}) => {

  if (model) return model;

  await selectBackend();

  if (await hasAIDetectorModel()) {
    model = await coco.load({
      base: "lite_mobilenet_v2",
      modelUrl: LOCAL_MODEL_URL,
    });
  } else {
    if (!allowDownload) {
      throw new Error("The local object detection model is not installed.");
    }

    const downloadedModel = await tf.loadGraphModel(DOWNLOAD_MODEL_URL, { onProgress });
    try {
      await downloadedModel.save(LOCAL_MODEL_URL);
    } finally {
      downloadedModel.dispose();
    }
    model = await coco.load({
      base: "lite_mobilenet_v2",
      modelUrl: LOCAL_MODEL_URL,
    });
  }

  console.log("COCO-SSD model loaded using:", backendUsed);

  return model;

};

/* ============================================
   OBJECT DETECTION
============================================ */

export const detectObjects = async (video) => {

  if (!model) throw new Error("The local object detection model is not loaded.");

  /* Throttle detection (max ~10 FPS) */

  const now = Date.now();

  if (now - lastRun < 100)
    return [];

  lastRun = now;

  const predictions = await model.detect(video, 20, 0.6);
  return predictions.filter(p => p.score > 0.6);

};