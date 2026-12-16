import test from "node:test";
import assert from "node:assert/strict";
import {
  getMediaPipeObjectModelUrl,
  isValidMediaPipeObjectModel,
} from "./mediapipeObjectDetector.js";

test("MediaPipe object model is pinned to the official local-download asset", () => {
  assert.equal(
    getMediaPipeObjectModelUrl(),
    "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite",
  );
});

test("MediaPipe model validation rejects non-TFLite and truncated downloads", () => {
  const valid = new Uint8Array(8);
  valid.set([0x54, 0x46, 0x4c, 0x33], 4);
  assert.equal(isValidMediaPipeObjectModel(valid), true);
  assert.equal(isValidMediaPipeObjectModel(new Uint8Array(7)), false);
  assert.equal(isValidMediaPipeObjectModel(new Uint8Array(8)), false);
});
