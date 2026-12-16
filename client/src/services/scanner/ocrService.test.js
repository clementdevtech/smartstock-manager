import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateOtsuThreshold,
  getOcrLanguageModelUrl,
} from "./ocrService.js";

test("OCR language model download URL is restricted to supported local OCR languages", () => {
  assert.equal(
    getOcrLanguageModelUrl("eng"),
    "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
  );
  assert.throws(() => getOcrLanguageModelUrl("unknown"), /not supported/);
});

test("document thresholding separates dark text from a light background", () => {
  const histogram = new Uint32Array(256);
  histogram[20] = 100;
  histogram[240] = 100;
  const threshold = calculateOtsuThreshold(histogram, 200);
  assert.ok(threshold >= 20 && threshold < 240);
});
