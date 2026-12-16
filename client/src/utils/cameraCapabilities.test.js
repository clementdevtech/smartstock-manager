import test from "node:test";
import assert from "node:assert/strict";
import {
  clampDigitalZoom,
  getCameraCapabilityStatus,
} from "./cameraCapabilities.js";

test("camera capability status distinguishes missing autofocus and hardware zoom", () => {
  const status = getCameraCapabilityStatus({
    label: "Integrated Camera",
    getCapabilities: () => ({
      exposureMode: ["manual", "continuous"],
      whiteBalanceMode: ["manual", "continuous"],
    }),
    getSettings: () => ({
      width: 1280,
      height: 720,
      frameRate: 30,
      exposureMode: "continuous",
    }),
  });
  assert.equal(status.name, "Integrated Camera");
  assert.equal(status.width, 1280);
  assert.equal(status.autofocus, "unavailable");
  assert.equal(status.hardwareZoom, null);
  assert.deepEqual(status.exposureMode, ["manual", "continuous"]);
});

test("camera capability status identifies reported continuous autofocus and zoom", () => {
  const status = getCameraCapabilityStatus({
    getCapabilities: () => ({
      focusMode: ["manual", "continuous"],
      zoom: { min: 1, max: 4, step: 0.1 },
    }),
    getSettings: () => ({
      width: 1920,
      height: 1080,
      frameRate: 30,
    }),
  });
  assert.equal(status.autofocus, "supported");
  assert.equal(status.hardwareZoom.max, 4);
});

test("digital zoom stays within the safe 1x to 2x preview range", () => {
  assert.equal(clampDigitalZoom(0.5), 1);
  assert.equal(clampDigitalZoom(1.75), 1.75);
  assert.equal(clampDigitalZoom(3), 2);
  assert.equal(clampDigitalZoom("bad"), 1);
});
