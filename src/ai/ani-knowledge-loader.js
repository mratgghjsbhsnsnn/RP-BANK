// Recursive, manifest-optional Knowledge loader for Ani.
// Files placed anywhere under knowledge/ are discovered automatically.
import path from "node:path";
import { readdir, readFile } from "node:fs/promises";

export const ANI_KNOWLEDGE_EXTENSIONS = Object.freeze([
  ".md", ".markdown", ".txt", ".text", ".csv", ".tsv", ".json"
]);

const DEFAULTS = Object.freeze({
  maxDocBytes: 4_000_000,
  maxTotalBytes: 20_000_000,
  maxChunks: 30_000,
  maxFiles: 1_000,
  maxDepth: 8,
});
const IGNORED_DIRS = new Set([".git", "node_modules", ".cache", "__pycache__"]);

function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function normalizeRelative(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\.\//, "");
}

function safeManifestPath(root, value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const relative = normalizeRelative(value.trim());
  if (relative.startsWith("/") || relative.split("/").some(part => !part || part === "." || part === "..")) return null;
  const absolute = path.resolve(root, ...relative.split("/"));
  return isInside(root, absolute) ? relative : null;
}

function clampInteger(value, fallback, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.floor(number))) : fallback;
}

/**
 * Discover and index Knowledge documents recursively. manifest.json is optional:
 * when present it only supplies preferred ordering and display titles; it no
 * longer acts as an allow-list. Symlinks, hidden files, and hidden folders are
 * ignored so the loader cannot escape the Knowledge directory.
 */
export async function loadKnowledgeCorpus({
  dir,
  splitChunks,
  maxDocBytes = DEFAULTS.maxDocBytes,
  maxTotalBytes = DEFAULTS.maxTotalBytes,
  maxChunks = DEFAULTS.maxChunks,
  maxFiles = DEFAULTS.maxFiles,
  maxDepth = DEFAULTS.maxDepth,
} = {}) {
  if (!dir || typeof splitChunks !== "function") throw new TypeError("loadKnowledgeCorpus requires dir and splitChunks");

  const root = path.resolve(dir);
  const limits = {
    maxDocBytes: clampInteger(maxDocBytes, DEFAULTS.maxDocBytes, 1, 8_000_000),
    maxTotalBytes: clampInteger(maxTotalBytes, DEFAULTS.maxTotalBytes, 1, 32_000_000),
    maxChunks: clampInteger(maxChunks, DEFAULTS.maxChunks, 100, 100_000),
    maxFiles: clampInteger(maxFiles, DEFAULTS.maxFiles, 1, 5_000),
    maxDepth: clampInteger(maxDepth, DEFAULTS.maxDepth, 0, 16),
  };

  let manifest = {};
  let manifestError = null;
  try {
    manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) manifest = {};
  } catch (error) {
    if (error?.code !== "ENOENT") manifestError = `อ่าน manifest.json ไม่สำเร็จ: ${error.message}`;
  }

  const titleByPath = new Map();
  const preferredPaths = [];
  for (const entry of Array.isArray(manifest.files) ? manifest.files : []) {
    const rawPath = typeof entry === "string" ? entry : entry?.file;
    const relative = safeManifestPath(root, rawPath);
    if (!relative) continue;
    const extension = path.extname(relative).toLowerCase();
    if (!ANI_KNOWLEDGE_EXTENSIONS.includes(extension) || relative.toLowerCase() === "manifest.json") continue;
    if (!preferredPaths.includes(relative)) preferredPaths.push(relative);
    if (typeof entry === "object" && entry?.title) titleByPath.set(relative, String(entry.title).slice(0, 160));
  }

  const discovered = [];
  const scanErrors = [];
  async function walk(folder, depth) {
    if (depth > limits.maxDepth || discovered.length >= limits.maxFiles) return;
    let entries;
    try { entries = await readdir(folder, { withFileTypes: true }); }
    catch (error) { scanErrors.push(`${path.relative(root, folder) || "."}: ${error.message}`); return; }
    entries.sort((a, b) => a.name.localeCompare(b.name, "en"));
    for (const entry of entries) {
      if (discovered.length >= limits.maxFiles) break;
      if (!entry.name || entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) await walk(path.join(folder, entry.name), depth + 1);
        continue;
      }
      // Dirent symlinks are deliberately ignored; only regular files are read.
      if (!entry.isFile()) continue;
      const extension = path.extname(entry.name).toLowerCase();
      if (!ANI_KNOWLEDGE_EXTENSIONS.includes(extension)) continue;
      const absolute = path.join(folder, entry.name);
      if (!isInside(root, absolute)) continue;
      const relative = normalizeRelative(path.relative(root, absolute));
      if (relative.toLowerCase() === "manifest.json") continue;
      discovered.push(relative);
    }
  }
  await walk(root, 0);

  const discoveredSet = new Set(discovered);
  const ordered = [
    ...preferredPaths.filter(relative => discoveredSet.has(relative)),
    ...discovered.filter(relative => !preferredPaths.includes(relative)),
  ];

  const chunks = [];
  const loaded = [];
  const skipped = [];
  let bytes = 0;
  for (const relative of ordered) {
    if (chunks.length >= limits.maxChunks) { skipped.push({ name: relative, reason: "ถึงขีดจำกัดจำนวน chunks" }); continue; }
    const absolute = path.resolve(root, ...relative.split("/"));
    if (!isInside(root, absolute)) { skipped.push({ name: relative, reason: "เส้นทางไม่ปลอดภัย" }); continue; }
    try {
      const content = await readFile(absolute);
      if (!content.length) { skipped.push({ name: relative, reason: "ไฟล์ว่าง" }); continue; }
      if (content.length > limits.maxDocBytes) { skipped.push({ name: relative, reason: "ไฟล์ใหญ่เกินขนาดต่อไฟล์" }); continue; }
      if (bytes + content.length > limits.maxTotalBytes) { skipped.push({ name: relative, reason: "เกินขนาดรวมของคลังความรู้" }); continue; }
      const docTitle = titleByPath.get(relative) || relative;
      const text = content.toString("utf8").replace(/\u0000/g, "");
      const newChunks = splitChunks(text, docTitle);
      if (!newChunks.length) { skipped.push({ name: relative, reason: "ไม่มีข้อความที่ใช้ค้นหาได้" }); continue; }
      const room = limits.maxChunks - chunks.length;
      chunks.push(...newChunks.slice(0, room));
      bytes += content.length;
      loaded.push({ name: relative, title: docTitle, bytes: content.length, chunks: Math.min(newChunks.length, room) });
    } catch (error) {
      skipped.push({ name: relative, reason: error.message });
    }
  }

  return {
    chunks,
    files: loaded,
    bytes,
    skipped,
    error: manifestError,
    scanErrors,
    limits,
    discovered: discovered.length,
  };
}
