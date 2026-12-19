import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { copyOf, mastheadTone } from "../src/render/coverCopy.js";

/** Light cover copies for the archive. Works in a temporary folder with covers drawn here. */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "browstack-covers-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const mac = { skip: process.platform === "darwin" ? false : "sips is macOS only" };

type Rgb = [number, number, number];
// A 24-bit BMP, painted by pixel position; topDown as sips writes it, bottom-up as the format's default
function bmp(width: number, height: number, paint: (x: number, y: number) => Rgb, topDown = true): Buffer {
  const stride = Math.ceil((width * 3) / 4) * 4;
  const buf = Buffer.alloc(54 + stride * height);
  buf.write("BM", 0, "latin1");
  buf.writeUInt32LE(buf.length, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(topDown ? -height : height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y);
      buf.set([b, g, r], 54 + stride * (topDown ? y : height - 1 - y) + x * 3);
    }
  return buf;
}
const NIGHT: Rgb = [27, 65, 69];
const CREAM: Rgb = [242, 221, 180];
const skyOver = (sky: Rgb, ground: Rgb, h: number) => (_x: number, y: number) => (y < h / 3 ? sky : ground);

test("masthead tone is read from the top left, whichever way the rows are stored", () => {
  for (const topDown of [true, false]) {
    assert.equal(mastheadTone(bmp(16, 24, skyOver(NIGHT, CREAM, 24), topDown)), "dark");
    assert.equal(mastheadTone(bmp(16, 24, skyOver(CREAM, NIGHT, 24), topDown)), "light");
  }
  assert.equal(mastheadTone(bmp(16, 24, (x) => (x < 9 ? CREAM : NIGHT))), "light", "the right side doesn't count");
  for (const edge of [2, 5, 7]) assert.equal(mastheadTone(bmp(16, 24, (x) => (x < edge ? NIGHT : CREAM))), "mixed", `wall edge at ${edge}`);
});

test("masthead tone: anything that isn't a complete BMP is unknown, not an error", () => {
  const good = bmp(16, 24, () => NIGHT);
  for (const bad of [Buffer.alloc(0), Buffer.from("not an image"), good.subarray(0, 60), Buffer.alloc(2000)])
    assert.equal(mastheadTone(bad), null);
});

test("a cover gets one small JPEG copy, reused until the cover changes", mac, async () => {
  const src = path.join(tmp, "issue-1.png");
  const dir = path.join(tmp, "cache");
  fs.writeFileSync(src, bmp(400, 600, skyOver(NIGHT, CREAM, 600)));
  const [a, b] = await Promise.all([copyOf(src, dir), copyOf(src, dir)]);
  assert.equal(a.tone, "dark");
  assert.equal(a.file, b.file);
  assert.equal(fs.readFileSync(a.file).subarray(0, 2).toString("hex"), "ffd8", "a JPEG");
  assert.ok(fs.statSync(a.file).size < fs.statSync(src).size);
  assert.equal(fs.statSync(a.file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal((await copyOf(src, dir)).file, a.file);

  // Restoring a backup can bring back an older date, so any change of date counts, not only a newer one
  fs.writeFileSync(src, bmp(400, 600, skyOver(CREAM, NIGHT, 600)));
  fs.utimesSync(src, 1_000_000_000, 1_000_000_000);
  const c = await copyOf(src, dir);
  assert.equal(c.tone, "light");
  assert.deepEqual(fs.readdirSync(dir), [path.basename(c.file)], "the outdated copy and temporary files are gone");

  // The cache is disposable: deleting it while the server runs just makes the copy again
  fs.rmSync(c.file);
  const again = await copyOf(src, dir);
  assert.ok(fs.existsSync(again.file));
  assert.equal(again.tone, "light");
});

test("issue 1's copy doesn't replace issue 11's", mac, async () => {
  const dir = path.join(tmp, "cache2");
  for (const n of [11, 1]) fs.writeFileSync(path.join(tmp, `issue-${n}.png`), bmp(60, 90, () => NIGHT));
  await copyOf(path.join(tmp, "issue-11.png"), dir);
  await copyOf(path.join(tmp, "issue-1.png"), dir);
  assert.equal(fs.readdirSync(dir).length, 2);
});

test("a cover that can't be copied is served as it is", async () => {
  const src = path.join(tmp, "issue-2.png");
  fs.writeFileSync(src, "not an image");
  const dir = path.join(tmp, "cache3");
  assert.deepEqual(await copyOf(src, dir), { file: src, tone: null });
  assert.deepEqual(fs.readdirSync(dir), [], "no leftovers");
});
