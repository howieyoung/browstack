import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { CONFIG } from "../config.js";
import { findCover } from "../issue.js";

/**
 * Light copies of the covers for the archive pages. A generated cover is a 2–3 MB PNG, and the cover wall shows
 * every issue at once, so the archive serves a JPEG of the same size in pixels instead (about 0.4 MB).
 * While at it, the copy records whether the cover is dark, light or a mix of both where the masthead sits,
 * so the wordmark can be set in a way that reads on it.
 *
 * Copies are a disposable cache in data/cache/covers (0700, gitignored), made by macOS's own `sips`.
 * The name carries the source's size and modification time, so a redrawn or restored cover gets a new copy.
 * Anything that fails (not a Mac, unreadable file) falls back to the original cover.
 */

export type CoverTone = "dark" | "light" | "mixed";

export interface CoverCopy {
  file: string;
  tone: CoverTone | null; // null: unknown, the page treats it like "mixed"
}

const SIPS = "/usr/bin/sips";
const JPEG_QUALITY = "80";
const MAX_PARALLEL = 4;
const run = promisify(execFile);
const sips = (args: string[]) => run(SIPS, args, { timeout: 20_000 });

// Where the masthead sits on a cover: the top eighth, left of the middle. Read from a tiny BMP, the one format that needs no decoder.
const GRID = { cols: 16, rows: 24 };
const MASTHEAD = { cols: 9, rows: 3 };
const DARK_BELOW = 0.45;
const MOSTLY = 0.9; // a wall edge or a window behind a letter or two is enough to lose them

export function mastheadTone(bmp: Buffer): CoverTone | null {
  if (bmp.length < 54 || bmp.toString("latin1", 0, 2) !== "BM") return null;
  const start = bmp.readUInt32LE(10);
  const width = bmp.readInt32LE(18);
  const height = bmp.readInt32LE(22); // negative: rows are stored top-down
  const bytes = bmp.readUInt16LE(28) / 8;
  const rows = Math.abs(height);
  const stride = Math.ceil((width * bytes) / 4) * 4;
  if ((bytes !== 3 && bytes !== 4) || width < MASTHEAD.cols || rows < MASTHEAD.rows) return null;
  if (bmp.length < start + stride * rows) return null;
  let dark = 0;
  for (let y = 0; y < MASTHEAD.rows; y++) {
    const row = start + stride * (height < 0 ? y : rows - 1 - y);
    for (let x = 0; x < MASTHEAD.cols; x++) {
      const [b, g, r] = bmp.subarray(row + x * bytes);
      if ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < DARK_BELOW) dark++;
    }
  }
  const share = dark / (MASTHEAD.rows * MASTHEAD.cols);
  return share >= MOSTLY ? "dark" : share <= 1 - MOSTLY ? "light" : "mixed";
}

// At most MAX_PARALLEL conversions at once: the first visit after an upgrade may need one per issue
let running = 0;
const queue: Array<() => void> = [];
async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => queue.push(resolve));
  else running++;
  try {
    return await job();
  } finally {
    const next = queue.shift();
    if (next) next(); // hands its slot over
    else running--;
  }
}

async function makeCopy(source: string, dir: string, base: string, key: string): Promise<CoverCopy> {
  const tmp = path.join(dir, `.${key}.${process.pid}`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    // allSettled: both must have stopped writing before the cleanup below
    const done = await Promise.allSettled([
      sips(["-s", "format", "jpeg", "-s", "formatOptions", JPEG_QUALITY, source, "--out", `${tmp}.jpg`]),
      sips(["-z", String(GRID.rows), String(GRID.cols), "-s", "format", "bmp", source, "--out", `${tmp}.bmp`]),
    ]);
    if (done.some((d) => d.status === "rejected")) return { file: source, tone: null };
    const tone = mastheadTone(fs.readFileSync(`${tmp}.bmp`));
    if (!tone) return { file: source, tone };
    for (const old of fs.readdirSync(dir)) if (old.startsWith(`${base}.`)) fs.rmSync(path.join(dir, old), { force: true });
    const file = path.join(dir, `${key}.${tone}.jpg`);
    fs.chmodSync(`${tmp}.jpg`, 0o600);
    fs.renameSync(`${tmp}.jpg`, file);
    return { file, tone };
  } catch {
    return { file: source, tone: null };
  } finally {
    for (const ext of ["jpg", "bmp"]) fs.rmSync(`${tmp}.${ext}`, { force: true });
  }
}

const copies = new Map<string, Promise<CoverCopy>>();

export async function copyOf(
  source: string,
  dir = path.join(CONFIG.dataDir, "cache", "covers"),
): Promise<CoverCopy> {
  const { mtimeMs, size } = fs.statSync(source);
  const base = path.basename(source, path.extname(source));
  const key = `${base}.${Math.floor(mtimeMs)}-${size}`;
  for (const tone of ["dark", "light", "mixed"] as const) {
    const file = path.join(dir, `${key}.${tone}.jpg`);
    if (fs.existsSync(file)) return { file, tone };
  }
  // Remembered so that one copy is made per cover however many requests ask, and a cover that can't be copied isn't retried on each of them
  const id = path.join(dir, key);
  const pending = copies.get(id);
  if (pending) {
    const copy = await pending;
    if (fs.existsSync(copy.file)) return copy;
  }
  const made = limited(() => makeCopy(source, dir, base, key));
  copies.set(id, made);
  return made;
}

// The archive never borrows another issue's art: this issue's own cover, or the bundled default. Null only if neither exists.
export async function coverCopy(n: number): Promise<CoverCopy | null> {
  const source = findCover(n, { exactOnly: true });
  return source ? copyOf(source) : null;
}

export async function coverTones(numbers: number[]): Promise<Map<number, CoverTone | null>> {
  return new Map(await Promise.all(numbers.map(async (n) => [n, (await coverCopy(n))?.tone ?? null] as const)));
}
