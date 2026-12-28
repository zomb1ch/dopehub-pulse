#!/usr/bin/env node
// Packs this module into dist/<id>-<version>.dhmod and writes SHA256SUMS.txt.
// Run: npm install && npm run pack
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, "dist");
const EXCLUDED_DIRS = new Set([".git", ".github", "node_modules", "dist", ".cache", "__pycache__", ".idea", ".vscode"]);
const EXCLUDED_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
const EXCLUDED_EXT = new Set([".log", ".dhmod", ".zip"]);

function collect(dir, rel = "", files = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const next = path.posix.join(rel, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      collect(path.posix.join(dir, entry.name), next, files);
    } else if (entry.isFile()) {
      if (EXCLUDED_FILES.has(entry.name) || EXCLUDED_EXT.has(path.extname(entry.name).toLowerCase())) continue;
      files.push(next);
    }
  }
  return files;
}

const manifestPath = path.join(root, "module.json");
if (!fs.existsSync(manifestPath)) {
  console.error("module.json не найден в корне проекта");
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
for (const field of ["id", "name", "version"]) {
  if (!manifest[field]) {
    console.error(`module.json: заполните поле ${field}`);
    process.exit(1);
  }
}
if (!/^[a-z0-9][a-z0-9._-]{2,79}$/.test(manifest.id) || !manifest.id.includes(".")) {
  console.error("id должен быть в формате reverse-DNS, например com.example.myproject");
  process.exit(1);
}
if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(manifest.version)) {
  console.error("version должна быть в формате SemVer, например 1.0.0");
  process.exit(1);
}
const files = collect("");
const entries = {};
for (const rel of files) {
  entries[rel] = new Uint8Array(fs.readFileSync(path.join(root, ...rel.split("/"))));
}
const zip = Buffer.from(zipSync(entries, { level: 9 }));
const fileName = `${manifest.id}-${manifest.version}.dhmod`;
fs.mkdirSync(distDir, { recursive: true });
fs.writeFileSync(path.join(distDir, fileName), zip);
const sha256 = createHash("sha256").update(zip).digest("hex");
fs.writeFileSync(path.join(distDir, "SHA256SUMS.txt"), `${sha256} *${fileName}\n`, "utf8");
console.log(`Готово: dist/${fileName}`);
console.log(`  файлов: ${files.length}, размер: ${(zip.length / 1024).toFixed(1)} КБ`);
console.log(`  sha256: ${sha256}`);
console.log("  dist/SHA256SUMS.txt");
console.log("\nДальше: закоммитьте изменения, создайте тег v" + manifest.version + " и опубликуйте GitHub Release с файлами из dist/.");
