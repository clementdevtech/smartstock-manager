import { useCallback, useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { acceptCameraBarcode, BarcodeScanBuffer } from "../utils/pos";

const noReadExceptionNames = new Set([
  "NotFoundException",
  "ChecksumException",
  "FormatException",
]);

const isExpectedNoRead = (error) =>
  [error?.name, error?.kind, error?.getKind?.()]
    .some((name) => noReadExceptionNames.has(name));

const CameraScanner = ({
  onDetected,
  onClose,
  warehouseMode = false,
  enableHardwareScanner = true,
}) => {
  const videoRefs = useRef([]);
  const onDetectedRef = useRef(onDetected);
  const scanHistoryRef = useRef(new Map());
  const hardwareBufferRef = useRef(new BarcodeScanBuffer());
  const zoomTrackRef = useRef(null);
  const streamsRef = useRef([]);
  const decodeCanvasRef = useRef(null);
  const decodeTimerRef = useRef(null);
  const decodeBusyRef = useRef(false);
  const noReadStartedRef = useRef(0);
  const [cameraStatus, setCameraStatus] = useState("stopped");
  const [cameraError, setCameraError] = useState("");
  const [cameraName, setCameraName] = useState("");
  const [cameraResolution, setCameraResolution] = useState({ width: 0, height: 0 });
  const [cameraFrameRate, setCameraFrameRate] = useState(0);
  const [cameraDevices, setCameraDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [cameraCapabilities, setCameraCapabilities] = useState({});
  const [hardwareZoomRange, setHardwareZoomRange] = useState(null);
  const [digitalZoom, setDigitalZoom] = useState(1);
  const [autoZoomEnabled, setAutoZoomEnabled] = useState(true);
  const [autoScanning, setAutoScanning] = useState(true);
  const [lastDetected, setLastDetected] = useState("");
  const [lookedUp, setLookedUp] = useState("");
  const [autoScanResult, setAutoScanResult] = useState("");
  const rearmTimerRef = useRef(null);
  const startRequestRef = useRef(0);
  const [scanCount, setScanCount] = useState(0);
  const [activeCameras, setActiveCameras] = useState(0);
  const [scanError, setScanError] = useState("");
  const [zoomRange, setZoomRange] = useState(null);
  const [autofocusStatus, setAutofocusStatus] = useState("Unavailable");

  onDetectedRef.current = onDetected;

  const reportDetected = (rawCode, source) => {
    const code = String(rawCode || "").trim();
    if (!code) return;
    if (source === "camera" && !acceptCameraBarcode(scanHistoryRef.current, code)) return;
    setScanCount((count) => count + 1);
    setLastDetected(code);
    setLookedUp(`Decoded ${code}`);
    setAutoScanResult(`Detected ${code}`);
    onDetectedRef.current?.({ code, source, confidence: 1 });
    if (source === "camera") {
      setAutoScanning(false);
      window.clearTimeout(rearmTimerRef.current);
      rearmTimerRef.current = window.setTimeout(() => {
        setAutoScanning(true);
        setAutoScanResult("Scanning re-armed");
      }, 1500);
    }
  };

  const stopStreams = useCallback((activeStreams = streamsRef.current) => {
    activeStreams.forEach((stream) => {
      stream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
    });
    streamsRef.current = [];
  }, []);

  const refreshCameras = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoDevices = devices.filter((device) => device.kind === "videoinput");
    setCameraDevices(videoDevices);
    if (!selectedDeviceId && videoDevices[0]) {
      setSelectedDeviceId(videoDevices[0].deviceId);
    }
  }, [selectedDeviceId]);

  const applyCameraCapabilities = useCallback((track) => {
    const capabilities = track?.getCapabilities?.() || {};
    const settings = track?.getSettings?.() || {};
    setCameraCapabilities(capabilities);
    setCameraResolution({
      width: Number(settings.width) || 0,
      height: Number(settings.height) || 0,
    });
    setCameraFrameRate(Number(settings.frameRate) || 0);

    if (Array.isArray(capabilities.focusMode) && capabilities.focusMode.includes("continuous")) {
      setAutofocusStatus("Supported");
    } else if (capabilities.focusDistance) {
      setAutofocusStatus("Manual focus available");
    } else {
      setAutofocusStatus("Not reported");
    }

    if (
      track.applyConstraints &&
      Array.isArray(capabilities.focusMode) &&
      capabilities.focusMode.includes("continuous")
    ) {
      void track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
    }
    if (
      track.applyConstraints &&
      Array.isArray(capabilities.exposureMode) &&
      capabilities.exposureMode.includes("continuous")
    ) {
      void track.applyConstraints({ advanced: [{ exposureMode: "continuous" }] }).catch(() => {});
    }
    if (
      track.applyConstraints &&
      Array.isArray(capabilities.whiteBalanceMode) &&
      capabilities.whiteBalanceMode.includes("continuous")
    ) {
      void track.applyConstraints({ advanced: [{ whiteBalanceMode: "continuous" }] }).catch(() => {});
    }

    if (
      track.applyConstraints &&
      capabilities.zoom &&
      Number.isFinite(capabilities.zoom.min) &&
      Number.isFinite(capabilities.zoom.max) &&
      capabilities.zoom.max > capabilities.zoom.min
    ) {
      const current = track.getSettings?.().zoom;
      const range = {
        min: capabilities.zoom.min,
        max: capabilities.zoom.max,
        step: capabilities.zoom.step || 0.1,
        value: Number.isFinite(current) ? current : capabilities.zoom.min,
      };
      setHardwareZoomRange(range);
      setZoomRange(range);
      zoomTrackRef.current = track;
    } else {
      setHardwareZoomRange(null);
      setZoomRange(null);
      zoomTrackRef.current = null;
    }
  }, []);

  const startCamera = useCallback(async (requestedDeviceId) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus("error");
      setCameraError("Camera access is not available in this browser.");
      return;
    }

    const requestId = ++startRequestRef.current;
    stopStreams();
    setCameraStatus("starting");
    setCameraError("");
    setScanError("");

    try {
      const deviceId = requestedDeviceId || selectedDeviceId ||
        (await navigator.mediaDevices.enumerateDevices())
          .find((device) => device.kind === "videoinput")?.deviceId;
      const stream = await navigator.mediaDevices.getUserMedia({
            video: deviceId
              ? {
                  deviceId: { exact: deviceId },
                  width: { ideal: 1280, max: 1920 },
                  height: { ideal: 720, max: 1080 },
                  frameRate: { ideal: 30, max: 30 },
                }
              : {
                  facingMode: { ideal: "environment" },
                  width: { ideal: 1280, max: 1920 },
                  height: { ideal: 720, max: 1080 },
                  frameRate: { ideal: 30, max: 30 },
                },
            audio: false,
          });

      if (!stream) throw new Error("No camera could be started.");
      if (requestId !== startRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamsRef.current = [stream];
      setActiveCameras(1);
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error("The selected camera has no video track.");

      const device = cameraDevices.find((item) => item.deviceId === track.getSettings?.().deviceId)
        || cameraDevices.find((item) => item.deviceId === deviceId);
      setCameraName(device?.label || track.label || "Unknown camera");
      applyCameraCapabilities(track);

      track.onended = () => {
        setCameraStatus("disconnected");
        setCameraError("The camera disconnected. Select or restart a camera.");
        stopStreams([stream]);
        setActiveCameras(0);
      };

      const video = videoRefs.current[0];
      if (video) {
        video.srcObject = stream;
        try {
          await video.play();
        } catch (playError) {
          if (playError?.name !== "AbortError") throw playError;
        }
      }
      setCameraStatus("live");
    } catch (error) {
      stopStreams();
      setActiveCameras(0);
      setCameraStatus("error");
      const name = error?.name;
      if (name === "NotAllowedError" || name === "SecurityError") {
        setCameraError("Camera permission was denied. Allow camera access in browser or desktop settings.");
      } else if (name === "NotFoundError" || name === "OverconstrainedError") {
        setCameraError("The selected camera is unavailable or disconnected.");
      } else {
        setCameraError(error?.message || "Could not start the camera.");
      }
    }
  }, [applyCameraCapabilities, cameraDevices, selectedDeviceId, stopStreams, warehouseMode]);

  const stopCamera = useCallback(() => {
    startRequestRef.current += 1;
    stopStreams();
    setActiveCameras(0);
    setCameraStatus("stopped");
    setCameraError("");
    videoRefs.current.forEach((video) => {
      if (video) video.srcObject = null;
    });
  }, [stopStreams]);

  useEffect(() => {
    const handleHardwareScan = (event) => {
      if (event.key === "Shift" || event.key === "CapsLock") return;
      if (event.ctrlKey || event.altKey || event.metaKey) {
        hardwareBufferRef.current.reset();
        return;
      }
      const code = hardwareBufferRef.current.push(event.key);
      if (code) {
        event.preventDefault();
        reportDetected(code, "hardware");
      }
    };

    if (enableHardwareScanner) {
      document.addEventListener("keydown", handleHardwareScan);
    }

    return () => {
      if (enableHardwareScanner) {
        document.removeEventListener("keydown", handleHardwareScan);
      }
      hardwareBufferRef.current.reset();
    };
  }, [enableHardwareScanner, warehouseMode]);

  useEffect(() => {
    void refreshCameras();
    const handleDeviceChange = () => {
      void refreshCameras();
      if (cameraStatus === "live" || cameraStatus === "disconnected") {
        void startCamera();
      }
    };
    navigator.mediaDevices?.addEventListener?.("devicechange", handleDeviceChange);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", handleDeviceChange);
  }, [cameraStatus, refreshCameras, startCamera]);

  useEffect(() => {
    void startCamera();
    return () => {
      window.clearTimeout(rearmTimerRef.current);
      stopCamera();
    };
  }, []);

  useEffect(() => {
    if (!decodeCanvasRef.current) return undefined;
    window.clearInterval(decodeTimerRef.current);
    if (cameraStatus !== "live" || !autoScanning) return undefined;

    const reader = new BrowserMultiFormatReader();
    decodeTimerRef.current = window.setInterval(() => {
      if (decodeBusyRef.current) return;
      const video = videoRefs.current[0];
      const canvas = decodeCanvasRef.current;
      if (!video?.videoWidth || !video?.videoHeight || !canvas) return;
      decodeBusyRef.current = true;
      try {
        const maxWidth = digitalZoom > 1 ? 960 : 640;
        const sourceWidth = video.videoWidth / digitalZoom;
        const sourceHeight = video.videoHeight / digitalZoom;
        const sourceX = (video.videoWidth - sourceWidth) / 2;
        const sourceY = (video.videoHeight - sourceHeight) / 2;
        const scale = Math.min(1, maxWidth / sourceWidth);
        canvas.width = Math.max(320, Math.round(sourceWidth * scale));
        canvas.height = Math.max(240, Math.round(sourceHeight * scale));
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(
          video,
          sourceX,
          sourceY,
          sourceWidth,
          sourceHeight,
          0,
          0,
          canvas.width,
          canvas.height,
        );
        const result = reader.decodeFromCanvas(canvas);
        if (result) {
          noReadStartedRef.current = 0;
          if (!hardwareZoomRange && autoZoomEnabled && digitalZoom < 1.75) {
            setDigitalZoom(1);
          }
          reportDetected(result.getText(), "camera");
        } else if (!noReadStartedRef.current) {
          noReadStartedRef.current = Date.now();
        } else if (
          !hardwareZoomRange &&
          autoZoomEnabled &&
          Date.now() - noReadStartedRef.current > 5000 &&
          digitalZoom < 2
        ) {
          setDigitalZoom((current) => Math.min(2, current + 0.25));
          noReadStartedRef.current = Date.now();
        }
      } catch (error) {
        if (!isExpectedNoRead(error)) {
          setScanError(error?.message || "Camera barcode decoding failed");
        }
      } finally {
        decodeBusyRef.current = false;
      }
    }, 220);
    return () => window.clearInterval(decodeTimerRef.current);
  }, [autoScanning, autoZoomEnabled, cameraStatus, digitalZoom, hardwareZoomRange]);

  const videoIndexes = warehouseMode
    ? [0, 1, 2, 3]
    : [0];

  const handleZoomChange = async (event) => {
    const value = Number(event.target.value);
    const track = zoomTrackRef.current;
    if (!track) {
      setDigitalZoom(value);
      return;
    }

    try {
      await track.applyConstraints({ advanced: [{ zoom: value }] });
      setZoomRange((current) => current && { ...current, value });
    } catch (error) {
      setScanError(error.message || "Could not adjust camera zoom");
    }
  };

  return (
    <section className="space-y-2" aria-label="Barcode scanner">
      <div className="grid gap-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="font-semibold">{cameraName || "Camera not selected"}</span>
            <span className={`ml-2 rounded-full px-2 py-1 text-xs font-bold ${cameraStatus === "live" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}>
              {cameraStatus === "live" ? "Live" : cameraStatus === "starting" ? "Starting" : cameraStatus === "disconnected" ? "Disconnected" : cameraStatus === "error" ? "Error" : "Stopped"}
            </span>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => void startCamera()} disabled={cameraStatus === "live" || cameraStatus === "starting"} className="rounded-lg border px-3 py-2 font-semibold disabled:opacity-50">
              Start camera
            </button>
            <button type="button" onClick={stopCamera} disabled={cameraStatus === "stopped"} className="rounded-lg border px-3 py-2 font-semibold disabled:opacity-50">
              Stop camera
            </button>
          </div>
        </div>
        <label className="block">
          Camera
          <select
            value={selectedDeviceId}
            onChange={(event) => {
              const deviceId = event.target.value;
              setSelectedDeviceId(deviceId);
              setCameraStatus("starting");
              window.setTimeout(() => void startCamera(deviceId), 0);
            }}
            className="mt-1 w-full rounded-lg border p-2 dark:border-slate-700 dark:bg-slate-900"
          >
            {cameraDevices.map((device, index) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label || `Camera ${index + 1}`}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-1 text-xs text-slate-600 dark:text-slate-300 sm:grid-cols-2">
          <span>Resolution: {cameraResolution.width ? `${cameraResolution.width}×${cameraResolution.height}` : "Unavailable"}</span>
          <span>Frame rate: {cameraFrameRate ? `${cameraFrameRate} fps` : "Unavailable"}</span>
          <span>Autofocus: {autofocusStatus}</span>
          <span>Zoom: {hardwareZoomRange ? "Hardware zoom" : "Digital preview zoom"}</span>
          <span>Exposure: {cameraCapabilities.exposureMode ? "Available" : "Unavailable"}</span>
          <span>White balance: {cameraCapabilities.whiteBalanceMode ? "Available" : "Unavailable"}</span>
        </div>
      </div>

      <div className={warehouseMode ? "grid grid-cols-2 gap-2" : "relative flex justify-center overflow-hidden rounded-lg bg-black"}>
        {videoIndexes.map((index) => (
          <video
            key={index}
            ref={(element) => { videoRefs.current[index] = element; }}
            autoPlay
            playsInline
            muted
            aria-label={`Camera ${index + 1}`}
            className="w-full rounded border bg-black"
            style={!hardwareZoomRange ? { transform: `scale(${digitalZoom})`, transformOrigin: "center" } : undefined}
          />
        ))}
        {cameraStatus === "live" && (
          <div className="pointer-events-none absolute inset-[12%] rounded-lg border-2 border-dashed border-emerald-300/90">
            <span className="absolute left-2 top-2 rounded bg-black/60 px-2 py-1 text-xs text-white">
              {autoScanning ? "Auto scan active" : "Scan re-arming"}
            </span>
          </div>
        )}
      </div>
      <canvas ref={decodeCanvasRef} className="hidden" aria-hidden="true" />
      {(hardwareZoomRange || !hardwareZoomRange) && cameraStatus === "live" && (
        <label className="flex items-center gap-3 text-sm">
          <span className="shrink-0">
            {hardwareZoomRange ? `Optical zoom ${zoomRange?.value?.toFixed(1) || ""}×` : `Digital zoom ${digitalZoom.toFixed(2)}×`}
          </span>
          <input
            type="range"
            aria-label={hardwareZoomRange ? "Optical camera zoom" : "Digital camera zoom"}
            min={hardwareZoomRange?.min || 1}
            max={hardwareZoomRange?.max || 2}
            step={hardwareZoomRange?.step || 0.25}
            value={hardwareZoomRange ? zoomRange?.value || hardwareZoomRange.min : digitalZoom}
            onChange={handleZoomChange}
            className="min-w-0 flex-1"
          />
          {!hardwareZoomRange && (
            <label className="flex shrink-0 items-center gap-2">
              <input type="checkbox" checked={autoZoomEnabled} onChange={(event) => setAutoZoomEnabled(event.target.checked)} />
              Auto
            </label>
          )}
        </label>
      )}
      <div className="flex items-center justify-between gap-3 rounded bg-gray-100 p-2 text-sm dark:bg-slate-800">
        <span>Scans: <strong>{scanCount}</strong>{activeCameras > 0 ? ` · ${activeCameras} camera${activeCameras === 1 ? "" : "s"} active` : ""}</span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-3 py-1.5 font-medium hover:bg-white dark:hover:bg-slate-700"
          >
            Close scanner
          </button>
        )}
      </div>
      {(lastDetected || lookedUp || autoScanResult) && (
        <div className="grid gap-1 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm dark:border-emerald-900 dark:bg-emerald-950/30">
          {lastDetected && <p><strong>Last detected:</strong> <span className="break-all font-mono">{lastDetected}</span></p>}
          {lookedUp && <p>{lookedUp}</p>}
          {autoScanResult && <p className="text-xs text-emerald-700 dark:text-emerald-300">{autoScanResult}</p>}
        </div>
      )}
      {cameraError && <p role="alert" className="rounded bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">{cameraError}</p>}
      {!activeCameras && !scanError && <p role="status" className="text-sm text-slate-500">Starting camera…</p>}
      {scanError && <p role="alert" className="rounded bg-rose-50 p-2 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{scanError}</p>}
    </section>
  );
};

export default CameraScanner;
