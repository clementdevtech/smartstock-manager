import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export function validateClientAssets(outputDirectory = resolve("client/dist")) {
  const root = resolve(outputDirectory);
  const indexPath = resolve(root, "index.html");
  const manifestPath = resolve(root, ".vite", "manifest.json");
  const missing = [];

  if (!existsSync(indexPath)) {
    throw new Error(`Vite entry point is missing: ${indexPath}`);
  }
  if (!existsSync(manifestPath)) {
    throw new Error(`Vite asset manifest is missing: ${manifestPath}`);
  }

  function checkFile(relativePath, source) {
    if (typeof relativePath !== "string" || !relativePath.trim()) {
      missing.push(`${source}: invalid asset path`);
      return;
    }

    const filePath = resolve(root, relativePath.replace(/^\/+/, ""));
    const fromRoot = relative(root, filePath);
    if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
      missing.push(`${source}: asset escapes build directory (${relativePath})`);
      return;
    }
    if (!existsSync(filePath)) missing.push(`${source}: ${relativePath}`);
  }

  const html = readFileSync(indexPath, "utf8");
  checkFile("logo.png", "public brand logo");
  checkFile("download/index.html", "mobile download landing page");

  for (const match of html.matchAll(/\b(?:src|href)\s*=\s*(["'])(.*?)\1/gi)) {
    const reference = match[2].trim();
    if (!reference || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(reference)) continue;
    const localPath = decodeURIComponent(reference.split(/[?#]/, 1)[0]);
    checkFile(localPath.replace(/^\.\//, ""), "index.html");
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const entries = Object.entries(manifest);
  if (entries.length === 0) throw new Error("Vite asset manifest is empty.");

  for (const [key, entry] of entries) {
    checkFile(entry.file, key);
    for (const asset of [...(entry.css || []), ...(entry.assets || [])]) {
      checkFile(asset, key);
    }
    for (const dependency of [...(entry.imports || []), ...(entry.dynamicImports || [])]) {
      if (!Object.hasOwn(manifest, dependency)) {
        missing.push(`${key}: manifest dependency is missing (${dependency})`);
      }
    }
  }

  if (missing.length) {
    throw new Error(`Vite build contains missing assets:\n- ${missing.join("\n- ")}`);
  }

  return { indexPath, manifestPath, assetCount: entries.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validateClientAssets();
  console.log(`Validated ${result.assetCount} Vite manifest entries and index assets.`);
}
