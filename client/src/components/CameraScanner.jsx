import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { startWarehouseCameras } from "../utils/multiCameraManager";
import { acceptCameraBarcode, BarcodeScanBuffer } from "../utils/pos";

const isExpectedNoRead = (error) =>
  ["NotFoundException", "ChecksumException", "FormatException"].includes(error?.name);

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
  const [scanCount, setScanCount] = useState(0);
  const [activeCameras, setActiveCameras] = useState(0);
  const [scanError, setScanError] = useState("");

  onDetectedRef.current = onDetected;

  const reportDetected = (rawCode, source) => {
    const code = String(rawCode || "").trim();
    if (!code) return;
    if (source === "camera" && !acceptCameraBarcode(scanHistoryRef.current, code)) return;
    setScanCount((count) => count + 1);
    onDetectedRef.current?.({ code, source, confidence: 1 });
  };

  useEffect(() => {
    let disposed = false;
    let streams = [];
    let scannerControls = [];
    const reader = new BrowserMultiFormatReader();

    const stopStreams = (activeStreams) => {
      activeStreams.forEach((stream) => {
        stream.getTracks().forEach((track) => track.stop());
      });
    };

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera access is not available in this environment");
      }

      streams = warehouseMode
        ? await startWarehouseCameras(4)
        : [await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: "environment" },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          })];

      if (disposed) {
        stopStreams(streams);
        return;
      }
      if (!streams.length) throw new Error("No camera could be started");

      setActiveCameras(streams.length);
      streams.forEach((stream, index) => {
        const video = videoRefs.current[index];
        if (!video) return;
        video.srcObject = stream;
        video.play().catch((error) => {
          if (!disposed) setScanError(error.message || "Could not start camera preview");
        });
      });

      const controls = await Promise.all(streams.map(async (_stream, index) => {
        const video = videoRefs.current[index];
        if (!video) return null;
        try {
          return await reader.decodeFromVideoElement(video, (result, error) => {
            if (disposed) return;
            if (result) {
              reportDetected(result.getText(), "camera");
            } else if (error && !isExpectedNoRead(error)) {
              setScanError(error.message || "Camera barcode decoding failed");
            }
          });
        } catch (error) {
          if (!disposed) setScanError(error.message || "Could not start barcode decoding");
          return null;
        }
      }));

      if (disposed) {
        controls.filter(Boolean).forEach((control) => control.stop());
      } else {
        scannerControls = controls.filter(Boolean);
      }
    };

    start().catch((error) => {
      if (!disposed) setScanError(error.message || "Could not access a camera");
    });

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
      disposed = true;
      if (enableHardwareScanner) {
        document.removeEventListener("keydown", handleHardwareScan);
      }
      scannerControls.forEach((control) => control.stop());
      stopStreams(streams);
      videoRefs.current.forEach((video) => {
        if (video) video.srcObject = null;
      });
      reader.reset();
      hardwareBufferRef.current.reset();
    };
  }, [enableHardwareScanner, warehouseMode]);

  const videoIndexes = warehouseMode
    ? [0, 1, 2, 3]
    : [0];

  return (
    <section className="space-y-2" aria-label="Barcode scanner">
      <div className={warehouseMode ? "grid grid-cols-2 gap-2" : "flex justify-center"}>
        {videoIndexes.map((index) => (
          <video
            key={index}
            ref={(element) => { videoRefs.current[index] = element; }}
            autoPlay
            playsInline
            muted
            aria-label={`Camera ${index + 1}`}
            className="w-full rounded border bg-black"
          />
        ))}
      </div>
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
      {!activeCameras && !scanError && <p role="status" className="text-sm text-slate-500">Starting camera…</p>}
      {scanError && <p role="alert" className="rounded bg-rose-50 p-2 text-sm text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">{scanError}</p>}
    </section>
  );
};

export default CameraScanner;
