import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const clientDirectory = path.resolve(scriptDirectory, "..");
const outputDirectory = path.join(clientDirectory, "public", "scanner-assets", "tesseract");
const tesseractDirectory = path.dirname(require.resolve("tesseract.js/package.json"));
const coreDirectory = path.dirname(require.resolve("tesseract.js-core/package.json"));
const mediaPipeWasmDirectory = path.dirname(
  require.resolve("@mediapipe/tasks-vision/vision_wasm_internal.js"),
);
const mediaPipeOutputDirectory = path.join(
  clientDirectory,
  "public",
  "scanner-assets",
  "mediapipe",
  "wasm",
);

await mkdir(outputDirectory, { recursive: true });
await mkdir(mediaPipeOutputDirectory, { recursive: true });
await Promise.all([
  copyFile(
    path.join(tesseractDirectory, "dist", "worker.min.js"),
    path.join(outputDirectory, "worker.min.js"),
  ),
  copyFile(
    path.join(coreDirectory, "tesseract-core-simd-lstm.wasm.js"),
    path.join(outputDirectory, "tesseract-core-simd-lstm.wasm.js"),
  ),
  copyFile(
    path.join(coreDirectory, "tesseract-core-simd-lstm.wasm"),
    path.join(outputDirectory, "tesseract-core-simd-lstm.wasm"),
  ),
  ...[
    "vision_wasm_internal.js",
    "vision_wasm_internal.wasm",
    "vision_wasm_module_internal.js",
    "vision_wasm_module_internal.wasm",
  ].map((file) => copyFile(
    path.join(mediaPipeWasmDirectory, file),
    path.join(mediaPipeOutputDirectory, file),
  )),
]);
