export const CAMERA_CONSTRAINTS = {
  idealWidth: 1920,
  idealHeight: 1080,
};

export const CAMERA_RESOLUTIONS = {
  "720p": { width: 1280, height: 720 },
  "1080p": { width: 1920, height: 1080 },
  maximum: { width: 3840, height: 2160 },
};

export function buildCameraConstraints({
  facingMode = "environment",
  audio = false,
  resolution = "1080p",
} = {}) {
  const requested = CAMERA_RESOLUTIONS[resolution] || CAMERA_RESOLUTIONS["1080p"];
  return {
    audio,
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: requested.width },
      height: { ideal: requested.height },
    },
  };
}

export async function startCamera({
  facingMode = "environment",
  deviceId,
  resolution = "1080p",
} = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera access is not available in this browser.");
  }

  const requested = CAMERA_RESOLUTIONS[resolution] || CAMERA_RESOLUTIONS["1080p"];
  const video = deviceId
    ? {
        deviceId: { exact: deviceId },
        width: { ideal: requested.width },
        height: { ideal: requested.height },
      }
    : buildCameraConstraints({ facingMode, resolution }).video;

  return navigator.mediaDevices.getUserMedia({ audio: false, video });
}

export function stopCameraStream(stream) {
  stream?.getTracks?.().forEach((track) => track.stop());
}

export async function enumerateCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((device) => device.kind === "videoinput");
}

export function getCameraTrack(stream) {
  return stream?.getVideoTracks?.()[0] || null;
}

export function getCameraResolution(stream) {
  const settings = getCameraTrack(stream)?.getSettings?.();
  return {
    width: Number.isFinite(settings?.width) ? settings.width : 0,
    height: Number.isFinite(settings?.height) ? settings.height : 0,
  };
}

export async function setCameraTorch(track, enabled) {
  if (!track?.applyConstraints) throw new Error("Torch control is not supported.");
  const capabilities = track.getCapabilities?.();
  if (!capabilities?.torch) throw new Error("Torch is not available on this camera.");
  await track.applyConstraints({ advanced: [{ torch: enabled }] });
}

export function captureVideoFrame(video, { maxWidth = 3840, quality = 0.92 } = {}) {
  if (!video?.videoWidth || !video?.videoHeight) {
    throw new Error("The camera preview is not ready.");
  }

  const scale = Math.min(1, maxWidth / video.videoWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Image capture is not supported.");

  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return {
    dataUrl: canvas.toDataURL("image/jpeg", quality),
    width: canvas.width,
    height: canvas.height,
  };
}

export function startFrameSampling(
  video,
  onSample,
  { intervalMs = 1000, maxWidth = 640, quality = 0.72, onError } = {},
) {
  if (typeof onSample !== "function") {
    throw new TypeError("A frame sampling callback is required.");
  }

  let stopped = false;
  let timer;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(timer);
  };

  timer = window.setInterval(() => {
    if (!video?.videoWidth || !video?.videoHeight) return;
    try {
      onSample(captureVideoFrame(video, { maxWidth, quality }));
    } catch (error) {
      onError?.(error);
      stop();
    }
  }, intervalMs);

  return stop;
}
