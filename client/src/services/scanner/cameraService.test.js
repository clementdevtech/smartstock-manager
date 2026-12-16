import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCameraConstraints,
  getCameraResolution,
  startFrameSampling,
  stopCameraStream,
} from "./cameraService.js";

test("buildCameraConstraints prefers the rear camera and disables audio", () => {
  const constraints = buildCameraConstraints();
  assert.equal(constraints.audio, false);
  assert.deepEqual(constraints.video.facingMode, { ideal: "environment" });
  assert.deepEqual(constraints.video.width, { ideal: 1920 });
  assert.deepEqual(constraints.video.height, { ideal: 1080 });
});

test("buildCameraConstraints supports a requested camera direction", () => {
  const constraints = buildCameraConstraints({ facingMode: "user", audio: true });
  assert.equal(constraints.audio, true);
  assert.deepEqual(constraints.video.facingMode, { ideal: "user" });
});

test("buildCameraConstraints supports lower and maximum practical resolutions", () => {
  assert.equal(buildCameraConstraints({ resolution: "720p" }).video.width.ideal, 1280);
  assert.equal(buildCameraConstraints({ resolution: "maximum" }).video.height.ideal, 2160);
});

test("getCameraResolution reports negotiated camera settings", () => {
  assert.deepEqual(getCameraResolution({
    getVideoTracks: () => [{ getSettings: () => ({ width: 2560, height: 1440 }) }],
  }), { width: 2560, height: 1440 });
  assert.deepEqual(getCameraResolution(null), { width: 0, height: 0 });
});

test("stopCameraStream stops every track", () => {
  const stopped = [];
  stopCameraStream({
    getTracks: () => [
      { stop: () => stopped.push("video") },
      { stop: () => stopped.push("audio") },
    ],
  });
  assert.deepEqual(stopped, ["video", "audio"]);
});

test("startFrameSampling returns a cleanup function for its interval", () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let stoppedTimer;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      setInterval: () => 17,
      clearInterval: (timer) => { stoppedTimer = timer; },
    },
  });

  try {
    const stop = startFrameSampling({}, () => {});
    stop();
    assert.equal(stoppedTimer, 17);
  } finally {
    if (originalWindow) {
      Object.defineProperty(globalThis, "window", originalWindow);
    } else {
      delete globalThis.window;
    }
  }
});
