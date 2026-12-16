# SmartStock POS Physical Acceptance Report

Report date: 2026-12-16

## Test environment

- Laptop: SmartStock POS development laptop
- Integrated camera: available through `/dev/video0`-`/dev/video3`
- Camera browser activation: verified at 1280x720
- USB barcode scanner: NOT CONNECTED
- Desktop backend: `http://127.0.0.1:3333`
- Desktop health: PostgreSQL configured and connected
- Existing inventory store: Store ID 1
- Existing test product: `Soko ngano 1kg`
- Existing barcode/SKU: `6164004597097`
- Baseline stock: 26 pieces

## Physical acceptance matrix

| Test | Status | Evidence / blocker |
|---|---|---|
| EAN-13 physical camera scan | NOT TESTED | The installed integrated camera activates, but no physical code scan was observed. |
| EAN-8 physical camera scan | NOT TESTED | No EAN-8 physical product or label was presented to the camera. |
| UPC-A physical camera scan | NOT TESTED | No UPC-A physical product or label was presented. |
| UPC-E physical camera scan | NOT TESTED | No UPC-E physical product or label was presented. |
| Code 128 physical camera scan | NOT TESTED | No Code 128 physical product or label was presented. |
| QR physical camera scan | NOT TESTED | No physical QR label was presented. |
| Camera distances/angles/lighting | NOT TESTED | Camera activation was verified; no physical label matrix was performed. |
| One scan produces one lookup | NOT TESTED | Camera duplicate-cooldown logic is unit-tested, but physical observation was not completed. |
| Existing product stock receive | VERIFIED | UI receive of 1 piece for `6164004597097` persisted quantity 26 to 27; movement record created with movement ID and quantity 1. |
| Existing product signed adjustment | VERIFIED | UI adjustment of -1 piece persisted and movement API returned quantity 26. The test sequence was restored to 26 pieces. |
| Database transaction persists | VERIFIED | Stock movement API returned 201 and the movement remained in `/api/items/stock-movements`. |
| Unknown barcode registration | VERIFIED | Manual lookup of `9998887776665` displayed unknown-barcode feedback and opened Add Item with SKU prefilled to `9998887776665`. |
| Duplicate transaction protection | VERIFIED (automated) | Movement replay protection uses a UUID and server-side `movementId` lookup. Physical repeated camera scan was not observed. |
| Repeated intentional scans | NOT TESTED | Camera cooldown and USB buffer are implemented, but real repeated hardware/physical scans are required. |
| Offline cache assets | NOT TESTED | Asset/cache implementation is present; no disconnected Electron restart pass was completed. |
| Offline desktop restart | NOT TESTED | The desktop app restarted for live validation, but network disconnection was not tested. |
| Offline history persistence | NOT TESTED | IndexedDB implementation passed unit tests; physical restart persistence was not completed. |
| USB keyboard-wedge scanner | NOT TESTED | No USB barcode scanner is attached. |
| Enter suffix handling | VERIFIED (automated) | `BarcodeScanBuffer` test passes for Enter suffix. |
| Tab suffix handling | VERIFIED (automated) | `BarcodeScanBuffer` test passes for Tab suffix after live acceptance fixes. |
| Scanner input does not submit unrelated forms | VERIFIED (automated) | USB handler prevents default only after a complete scan and POS scanner uses allowed targets. Physical form interaction remains NOT TESTED. |
| Rapid consecutive USB scans | NOT TESTED | No USB scanner is attached. |
| Client regression suite | VERIFIED | 63/63 tests passed. |
| Backend regression suite | VERIFIED | Passed. |
| Client ESLint | VERIFIED | Passed. |
| Production build | VERIFIED | Passed. |

## Live desktop findings and fixes

A real desktop inventory API issue was found during live validation:

- Error: `SqliteError: 24 values for 23 columns`
- Location: remote inventory item cache insert in `server/controllers/inventoryController.js`
- Fix: corrected the inventory insert to use exactly 23 placeholders and 23 values, including `syncStatus`
- Verification: `/api/items` returned 200 and loaded the live store inventory after desktop restart

Signed stock adjustments also exposed a UI validation issue:

- Negative adjustment values were converted but rejected by receive-only positivity validation
- Fix: receive/damage/return require positive quantities; count cannot be negative; adjustment must be non-zero
- Verification: UI adjustment of -1 created a persisted adjustment movement and changed stock correctly

## Actual live product evidence

The authenticated Inventory page loaded real inventory records. Examples:

- Soko ngano 1kg: barcode `6164004597097`, stock 26 pcs
- Azam Energy: barcode `6009644549320`
- Tropical Mint: barcode `6009632970044`
- Predator: barcode `5060608740253`
- Gomba Special: barcode `6161103030630`, 2 box

Manual lookup of `6164004597097` returned `Soko ngano 1kg` and current stock `26 pcs`.

Stock receive test:

- Before: 26 pcs
- Receive: +1 pcs
- After: 27 pcs
- Movement: `receive`, quantity `1`

Stock adjustment test:

- UI adjustment: -1 pcs
- Movement: `adjustment`, quantity `-1`
- API result: stock quantity 26 pcs
- Final restored quantity: 26 pcs

## Remaining blockers

Production readiness is not claimed. These are the remaining physical test blockers:

1. No keyboard-wedge USB barcode scanner was detected or selected for testing.
2. No real barcode/QR labels were scanned through the live camera in this session.
3. EAN-8, UPC-A, UPC-E, Code 128 and QR physical formats remain unverified.
4. Disconnected internet and two-desktop-restart persistence testing remain unperformed.
5. Real-distance, angle and lighting tests remain unperformed.
6. Repeated intentional physical scans and one-scan/one-lookup behavior remain unobserved.

## Production claim

The application does not have a physical-production-ready claim until the remaining items above are completed with actual products, devices and disconnected desktop restart evidence.
