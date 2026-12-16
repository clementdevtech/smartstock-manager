import test from "node:test";
import assert from "node:assert/strict";
import { createObjectTracker } from "./objectRecognitionService.js";

test("object tracker preserves ids for overlapping detections between frames", () => {
  const tracker = createObjectTracker();
  const first = tracker.update([
    { name: "cup", confidence: 0.9, bbox: [10, 10, 20, 20] },
  ]);
  const second = tracker.update([
    { name: "cup", confidence: 0.92, bbox: [11, 10, 20, 20] },
  ]);
  assert.equal(first[0].trackId, second[0].trackId);
});

test("object tracker assigns separate ids to new objects and reset frames", () => {
  const tracker = createObjectTracker();
  const first = tracker.update([
    { name: "cup", confidence: 0.9, bbox: [10, 10, 20, 20] },
  ]);
  const second = tracker.update([
    { name: "cup", confidence: 0.9, bbox: [80, 80, 20, 20] },
  ]);
  assert.notEqual(first[0].trackId, second[0].trackId);
  tracker.reset();
  const afterReset = tracker.update([
    { name: "cup", confidence: 0.9, bbox: [10, 10, 20, 20] },
  ]);
  assert.notEqual(second[0].trackId, afterReset[0].trackId);
});
