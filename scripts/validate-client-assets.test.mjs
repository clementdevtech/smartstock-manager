import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { validateClientAssets } from "./validate-client-assets.mjs";

function makeBuild() {
  const root = mkdtempSync(join(tmpdir(), "smartstock-vite-build-"));
  const write = (name, contents = "") => {
    const target = join(root, name);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, contents);
  };
  write("index.html", `
    <script type="module" src="./assets/index.js"></script>
    <link rel="stylesheet" href="./assets/index.css">
    <link rel="icon" href="./logo.png">
  `);
  write("assets/index.js");
  write("assets/index.css");
  write("assets/lazy.js");
  write("logo.png");
  write("download/index.html");
  write(".vite/manifest.json", JSON.stringify({
    "index.html": {
      file: "assets/index.js",
      isEntry: true,
      css: ["assets/index.css"],
      assets: ["logo.png"],
      dynamicImports: ["src/pages/Lazy.jsx"],
    },
    "src/pages/Lazy.jsx": { file: "assets/lazy.js" },
  }));
  return root;
}

test("validates HTML assets and static and lazy Vite manifest output", (t) => {
  const root = makeBuild();
  t.after(() => rmSync(root, { recursive: true, force: true }));

  assert.equal(validateClientAssets(root).assetCount, 2);
});

test("validates root-relative assets for static website builds", (t) => {
  const root = makeBuild();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "index.html"), `
    <script type="module" src="/assets/index.js"></script>
    <link rel="stylesheet" href="/assets/index.css">
    <link rel="icon" href="/logo.png">
  `);

  assert.equal(validateClientAssets(root).assetCount, 2);
});

test("rejects root-relative assets that escape the build directory", (t) => {
  const root = makeBuild();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "index.html"), '<script src="/../outside.js"></script>');

  assert.throws(() => validateClientAssets(root), /asset escapes build directory/);
});

test("rejects a stale HTML asset reference", (t) => {
  const root = makeBuild();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "index.html"), '<script src="./assets/old-hash.js"></script>');

  assert.throws(() => validateClientAssets(root), /index\.html: assets[\\/]old-hash\.js/);
});

test("rejects missing dynamic chunks and broken manifest dependencies", (t) => {
  const root = makeBuild();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  rmSync(join(root, "assets/lazy.js"));
  const manifestPath = join(root, ".vite/manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest["index.html"].imports = ["src/pages/Missing.jsx"];
  writeFileSync(manifestPath, JSON.stringify(manifest));

  assert.throws(() => validateClientAssets(root), /Missing\.jsx|lazy\.js/);
});
