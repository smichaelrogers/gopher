import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(__dirname, "..");
const outDir = join(webDir, "public", "stockfish");

const require = createRequire(import.meta.url);

let pkgPath;
try {
  pkgPath = require.resolve("stockfish/package.json");
} catch {
  console.warn("[sync-stockfish] stockfish package not installed yet, skipping.");
  process.exit(0);
}

const pkgDir = dirname(pkgPath);
const srcDir = existsSync(join(pkgDir, "bin"))
  ? join(pkgDir, "bin")
  : join(pkgDir, "src");

mkdirSync(outDir, { recursive: true });

const files = [
  "stockfish-19-lite.js",
  "stockfish-19-lite.wasm",
  "stockfish-19-lite-single.js",
  "stockfish-19-lite-single.wasm",
];

let copied = 0;
for (const file of files) {
  const src = join(srcDir, file);
  const dst = join(outDir, file);
  if (!existsSync(src)) {
    throw new Error(`[sync-stockfish] Missing expected Stockfish asset: ${src}`);
  }
  copyFileSync(src, dst);
  copied++;
}

console.log(`[sync-stockfish] Synced ${copied} Stockfish 19 WASM files into public/stockfish/`);
