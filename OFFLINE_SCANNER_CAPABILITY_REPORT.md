# Offline AI Scanner Capability Report

Report date: 2026-12-16

## POS scanner product status

The standalone visual-scanner page and Visual Scanner navigation entry have been removed. Scanner functionality now appears only in:

- Inventory: camera, USB scanner, manual barcode/SKU/name lookup, unknown-barcode registration, receive/count/adjust/damage/return transactions, and package-unit conversion.
- POS: camera and USB barcode lookup for cart operations.

This implementation is faster and narrower, but real-product barcode/QR scans and real inventory stock writes have not yet been completed on the target laptop.

## Executive status

The implementation is not fully accepted as an offline product. Camera access, browser OCR with a downloaded model, local scan history, local Ollama discovery, and local image preprocessing code are implemented or partially verified. The full disconnected-network acceptance sequence could not be completed because this environment cannot reproduce authenticated store state, browser-to-Electron desktop state, real user camera devices, or Swahili translation support in the application UI.

## Working locally and verified

- Client and server test suites pass.
- Client ESLint passes.
- Production client build passes.
- Qwen3-VL 2B is installed locally in Ollama and identified as a vision/capable model.
- Ollama model size: 1.889 GB in the API listing; 2.0 GB reported as loaded process size.
- Ollama benchmark processor: 100% CPU, with no NVIDIA or AMD GPU detected by the installer.
- Ollama can describe a real application icon in a live local HTTP test.
- Camera preview and frame capture were verified in Chromium at 1280x720 with a 640x360 capture.
- English Tesseract OCR was downloaded and verified with a generated 1600x900 invoice: 94 confidence and 1.605 seconds.
- MediaPipe EfficientDet Lite0 model download and Cache Storage installation were verified.
- English OCR model download and Cache Storage/IndexedDB installation were verified.
- IndexedDB scan history CRUD/search/delete/clear tests pass.
- Scan-history sync payload and server conflict tests pass.
- The 24-hour desktop scanner grant tests pass.
- The strict app CSP does not allow dynamic `eval`/`unsafe-eval`, and MediaPipe/OpenCV runtime assets remain usable only after explicit model/asset installation.

## Implemented but not fully verified on an actual device

- Live scanner camera preview and resolution selection.
- Barcode/QR scanning through ZXing.
- OpenCV.js preprocessing.
- MediaPipe object detection.
- TensorFlow.js object detection fallback.
- Local Ollama image questions.
- IndexedDB history persistence.
- Server scan-history synchronization and server-wins conflict handling.
- Offline Electron authentication grant and scanner-only route restriction.
- Service-worker application-shell caching.

## Translation status

The browser Transformers.js implementation remains a separate offline model system for supported English, Spanish, French, and German pairs.

Argos Translate 1.11 was installed locally and English↔Swahili package indexes were found. Each downloaded `.argosmodel` file is 73 MB.

Tested behavior:

- English→Swahili returned text successfully: `Hello, how are you?` → `Hello, jinsi ya kuwa?`
- English→Swahili first response took 6.802 seconds.
- Swahili→English failed under Argos runtime 1.11.0 because the installed runtime does not provide a Swahili stanza sentence-segmentation processor.
- English→Swahili result quality was weak and should not be presented as production-ready.

Swahili support is therefore not integrated into the scanner UI or claimed as working until a suitable tested model/runtime is available.

## Qwen benchmark

Laptop:

- CPU: Intel i7-1185G7, 8 logical cores.
- Memory: 14 GiB system memory.
- Ollama processor: 100% CPU.
- GPU utilization: not measured; no NVIDIA/AMD GPU detected.

Model:

- `qwen3-vl:2b`
- Listed model size: 1.889 GB.
- Parameter size: 2.1B.
- Quantization: Q4_K_M.
- Cold image response load time: 2.30 seconds.
- Cold prompt evaluation: 25.94 seconds.
- Cold generation: 4.90 seconds.
- Cold wall time: 33.19 seconds.
- Subsequent image response: 6.17 seconds wall time.
- Subsequent prompt evaluation: 0.21 seconds.
- Subsequent generation: 5.92 seconds.
- Test result: the model correctly described an application icon and identified visible chart elements.
- A first text/label prompt returned no visible label for the test icon.

Moondream was not installed or benchmarked.

## OpenCV and CSP finding

OpenCV.js was requested in an isolated-worker design investigation. The package's Embind runtime uses dynamic JavaScript invoker generation (`new Function`) and also failed under the strict CSP when loaded in the page. A dedicated worker does not eliminate the CSP rule for worker script evaluation; it inherits the document's script policy. An isolated worker would therefore still require `unsafe-eval`, or a separate OpenCV build/runtime without Embind dynamic invokers.

The current policy remains strict. OpenCV.js initialization reports a warning and the scanner uses the working Canvas fallback.

## Offline authentication

- Desktop-only 24-hour admin grant is implemented.
- Grant storage uses Electron `safeStorage`.
- Plaintext passwords are not stored.
- The grant contains only store-scoped identity metadata and expiry.
- Offline scanner-only mode blocks shared API requests and restricts routes to `/scanner`.
- Online authentication remains authoritative.
- Server synchronization requires an authenticated online session.
- Offline bearer fallback behavior remains a server authorization boundary and must be re-tested end-to-end on the desktop app.

## Scan history

- IndexedDB stores scan timestamp/type/text/barcode/object/AI/translation fields and optional local images.
- Records are isolated by admin/store/user.
- Search, delete, clear, and conflict status are implemented.
- User opt-in synchronization excludes all image data.
- Server conflict handling uses the newer server timestamp and server-wins.
- A local-only conflict is retained and marked `conflict`.

## Service worker and model assets

- Application shell, JS, CSS, scanner assets, Tesseract assets, and MediaPipe WASM are candidates for same-origin caching.
- APIs and private responses are excluded.
- OCR and object models require explicit user download.
- Argos models are stored outside the browser in the Python package cache.
- Translation browser assets are built and cached only after explicit model installation.

## Acceptance testing status

Pass in automated/unit/browser validation:

- Camera API activated a real browser media device and returned 1280x720.
- Captured a 640x360 JPEG frame.
- English OCR extracted generated invoice text.
- MediaPipe and English OCR model downloads completed explicitly.
- Local Qwen vision responses worked.
- Scan-history persistence tests passed.
- Client/build/lint tests passed.
- Server tests passed.

Not passed or not physically possible in this session:

- Barcode decoding on a physical barcode.
- QR decoding on a physical QR code.
- Physical camera object/Multi-object detection.
- MediaPipe live inference with a user-visible camera frame.
- Argos Swahili→English.
- Production Argos integration in the scanner UI.
- Laptop disconnected-network acceptance sequence.
- Close/reopen app with authenticated offline grant.
- Visual similarity model download and live search.
- Full offline desktop authentication/sync end-to-end.

## Files modified for this delivery

- [client/src/services/scanner/scanHistoryService.js](/home/moringa-school/Desktop/clement/smartstock-manager/client/src/services/scanner/scanHistoryService.js)
- [client/src/services/scanner/scanHistoryService.test.js](/home/moringa-school/Desktop/clement/smartstock-manager/client/src/services/scanner/scanHistoryService.test.js)
- [client/src/pages/Scanner.jsx](/home/moringa-school/Desktop/clement/smartstock-manager/client/src/pages/Scanner.jsx)
- [client/src/services/scanner/ocrService.js](/home/moringa-school/Desktop/clement/smartstock-manager/client/src/services/scanner/ocrService.js)
- [client/vite.config.js](/home/moringa-school/Desktop/clement/smartstock-manager/client/vite.config.js)
- [server/controllers/scannerController.js](/home/moringa-school/Desktop/clement/smartstock-manager/server/controllers/scannerController.js)
- [server/routes/scannerRoutes.js](/home/moringa-school/Desktop/clement/smartstock-manager/server/routes/scannerRoutes.js)
- [server/migrations/store/007_scanner_history.sql](/home/moringa-school/Desktop/clement/smartstock-manager/server/migrations/store/007_scanner_history.sql)
- [server/tests/scannerController.test.js](/home/moringa-school/Desktop/clement/smartstock-manager/server/tests/scannerController.test.js)
- [client/package.json](/home/moringa-school/Desktop/clement/smartstock-manager/client/package.json)

## Final limitation

The application must not be described as fully offline until physical camera, QR/barcode, local OCR, Ollama, translation, history, and close/reopen tests are completed while the laptop network is disconnected. No paid AI API or mandatory API key is required.
