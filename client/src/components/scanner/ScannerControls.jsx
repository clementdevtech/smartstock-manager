import { Camera, Flashlight, FlashlightOff, RefreshCcw, ScanLine } from "lucide-react";
import ImageUploader from "./ImageUploader";

export default function ScannerControls({
  mode,
  onModeChange,
  onCapture,
  onSwitchCamera,
  onToggleTorch,
  torchEnabled,
  torchSupported,
  onUpload,
  onAnalyze,
  onEnhanceDocument,
  busy,
}) {
  const modes = ["Search", "Text", "Translate", "Barcode", "Document", "Identify"];

  return (
    <div className="space-y-3">
      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Scanner mode">
        {modes.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={mode === item}
            onClick={() => onModeChange(item)}
            className={`shrink-0 rounded-full px-3 py-2 text-xs font-bold transition ${mode === item ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"}`}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <button type="button" onClick={onSwitchCamera} disabled={busy} className="grid h-11 w-11 place-items-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" aria-label="Switch camera" title="Switch camera">
          <RefreshCcw size={19} />
        </button>
        <button type="button" onClick={onCapture} disabled={busy} className="grid h-16 w-16 place-items-center rounded-full border-4 border-white bg-emerald-600 text-white shadow-lg ring-2 ring-emerald-600 disabled:opacity-50" aria-label="Capture image">
          <Camera size={25} />
        </button>
        <button type="button" onClick={onToggleTorch} disabled={!torchSupported || busy} className="grid h-11 w-11 place-items-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" aria-label={torchEnabled ? "Turn flashlight off" : "Turn flashlight on"} title="Toggle flashlight">
          {torchEnabled ? <FlashlightOff size={19} /> : <Flashlight size={19} />}
        </button>
      </div>

      <div className="flex items-center justify-center gap-3">
        <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-500"><ScanLine size={16} /> Local preview</span>
        <ImageUploader onSelected={onUpload} disabled={busy} />
        {["Text", "Document", "Translate", "Search", "Identify"].includes(mode) && (
          <button type="button" onClick={onAnalyze} disabled={busy} className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-slate-900">
            {["Text", "Document", "Translate"].includes(mode) ? "Extract text" : "Analyze image"}
          </button>
        )}
        {mode === "Document" && (
          <button type="button" onClick={onEnhanceDocument} disabled={busy} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 disabled:opacity-50 dark:border-slate-600 dark:text-slate-200">
            Enhance document
          </button>
        )}
      </div>
    </div>
  );
}
