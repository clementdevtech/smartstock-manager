# Live Camera and Continuous Barcode Acceptance Report

Report date: 2026-12-16

## Hardware identified

- Integrated camera: Bison Electronics `5986:910c`
- USB identifier: Sonix Technology Co., Ltd., Integrated Camera
- `/dev/video0` through `/dev/video3` were present
- Only integrated camera was detected by `navigator.mediaDevices`
- External USB webcam: NOT TESTED / NOT PROVIDED
- USB keyboard-wedge barcode scanner: NOT CONNECTED

## Browser-supported capabilities verified

The camera was started in Chromium/Electron through `navigator.mediaDevices.getUserMedia()`.

- Live stream: VERIFIED
- Camera name: VERIFIED as `Integrated Camera`
- Resolution: VERIFIED as `1280×720`
- Frame rate: VERIFIED as `30 fps`
- One active MediaStream video track: VERIFIED
- Stop camera: VERIFIED
- Restart camera: VERIFIED
- Track cleanup: VERIFIED; stopped camera left zero live tracks
- Restart: VERIFIED; one live track and `1280×720` preview
- Camera selector: IMPLEMENTED and verified with the only detected camera
- Continuous exposure: Browser reports `manual` and `continuous`; browser setting returned `continuous`
- Continuous white balance: Browser reports `manual` and `continuous`; browser setting returned `continuous`
- Digital zoom: VERIFIED UI controls at `1.00×` and `1.50×`, returning to `1.00×`
- Digital auto-zoom: IMPLEMENTED up to `2.00×` after 5 seconds without a decoded frame
- Hardware zoom: Browser reports no `zoom` capability
- Autofocus: Browser reports no `focusMode` or `focusDistance`; status is `Not reported`

The implementation does not claim that autofocus or optical zoom is hardware-supported.

## Actual implementation

- One stream is requested and existing streams are stopped before restart or camera switching.
- Track `ended` handling reports camera disconnection.
- Device changes refresh the camera list.
- Browser denial is displayed as a camera permission error.
- Missing/disconnected devices display clear errors.
- Frames are decoded at a 220 ms interval, approximately 4.5 attempts per second.
- Decoding is paused for 1.5 seconds after detection and then re-armed.
- Camera detections use the existing 1-second duplicate cooldown.
- Hardware zoom uses `MediaStreamTrack.applyConstraints()` when the browser reports a zoom range.
- Digital zoom crops the canvas rather than reporting optical zoom.
- A visual scanning guide, live status, resolution, frame rate, capability status, last code and re-arm status are displayed.

## Physical acceptance

| Test | Status | Evidence / blocker |
|---|---|---|
| Permission grant | VERIFIED | Browser activated the integrated camera and returned live settings. |
| Live preview | VERIFIED | Video dimensions were `1280×720` with one live track. |
| Start/stop/restart | VERIFIED | Stop left zero live tracks; restart restored one live track. |
| Camera switching | NOT TESTED | Only one camera is currently available. |
| Disconnection revocation | NOT TESTED | No physical device disconnect or permission revocation was performed. |
| Autofocus support | NOT TESTED | Browser capabilities did not report focus support. |
| Optical zoom support | NOT TESTED | Browser capabilities did not report zoom support. |
| Digital zoom | VERIFIED (UI) | `1.00×`, `1.50×`, and reset to `1.00×` were verified. |
| Auto digital zoom | NOT TESTED | Logic implemented and unit-covered by range utilities, but no physical missed-decode timeout was demonstrated. |
| EAN-13 physical scan | NOT TESTED | No physical EAN-13 product label was presented. |
| EAN-8 physical scan | NOT TESTED | No physical EAN-8 product label was presented. |
| UPC-A physical scan | NOT TESTED | No physical UPC-A product label was presented. |
| UPC-E physical scan | NOT TESTED | No physical UPC-E product label was presented. |
| Code 128 physical scan | NOT TESTED | No physical Code 128 label was presented. |
| QR physical scan | NOT TESTED | No physical QR label was presented. |
| Different distances/angles/lighting | NOT TESTED | No physical camera-label matrix was performed. |
| Detection latency | NOT TESTED | Physical decode timing was not observed. |
| CPU utilization | NOT TESTED | Continuous decoding CPU usage was not measured. |
| External USB webcam | NOT TESTED | No external webcam is connected. |
| USB barcode scanner | NOT TESTED | No USB barcode scanner is connected. |

## Regression

| Check | Status |
|---|---|
| Client tests | VERIFIED: 66 passed |
| Backend tests | VERIFIED |
| ESLint | VERIFIED |
| Production build | VERIFIED |

## Remaining limitations

- Reliable continuous barcode scanning cannot be physically claimed until real EAN/UPC/Code 128/QR labels are demonstrated.
- Autofocus remains unreported and is not claimed as supported.
- Optical zoom remains unsupported on the actual integrated camera.
- External cameras and keyboard-wedge scanners require separate physical tests.
- CPU usage and physical detection latency require a timed live scan session.
