export const getCameraCapabilityStatus = (track) => {
  const capabilities = track?.getCapabilities?.() || {};
  const settings = track?.getSettings?.() || {};
  const focusModes = Array.isArray(capabilities.focusMode) ? capabilities.focusMode : [];
  return {
    name: track?.label || "Unknown camera",
    width: Number(settings.width) || 0,
    height: Number(settings.height) || 0,
    frameRate: Number(settings.frameRate) || 0,
    autofocus:
      focusModes.includes("continuous")
        ? "supported"
        : capabilities.focusDistance
          ? "manual"
          : "unavailable",
    hardwareZoom:
      capabilities.zoom &&
      Number.isFinite(capabilities.zoom.min) &&
      Number.isFinite(capabilities.zoom.max) &&
      capabilities.zoom.max > capabilities.zoom.min
        ? capabilities.zoom
        : null,
    exposureMode: Array.isArray(capabilities.exposureMode)
      ? capabilities.exposureMode
      : [],
    whiteBalanceMode: Array.isArray(capabilities.whiteBalanceMode)
      ? capabilities.whiteBalanceMode
      : [],
  };
};

export const clampDigitalZoom = (zoom, minimum = 1, maximum = 2) => {
  const value = Number(zoom);
  if (!Number.isFinite(value)) return minimum;
  return Math.min(maximum, Math.max(minimum, value));
};
