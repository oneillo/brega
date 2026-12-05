// Makes build/icon.icns, the app's icon, from the drawing in build/icon.svg:
// each size macOS asks for is drawn by scripts/icon-render.cjs, then packed by
// iconutil, which comes with macOS. The .icns is kept in the repo, so
// packaging needs no drawing; run this again only when the drawing changes:
//   node scripts/icon.mjs
// Adapted from Corillo's scripts/icon/make-icns.mjs (by the same author, MIT).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const electron = createRequire(import.meta.url)("electron");

// The pictures inside a Mac .icns, by file name, and their size in pixels.
const ICONSET = [
  ["icon_16x16.png", 16],
  ["icon_16x16@2x.png", 32],
  ["icon_32x32.png", 32],
  ["icon_32x32@2x.png", 64],
  ["icon_128x128.png", 128],
  ["icon_128x128@2x.png", 256],
  ["icon_256x256.png", 256],
  ["icon_256x256@2x.png", 512],
  ["icon_512x512.png", 512],
  ["icon_512x512@2x.png", 1024],
];

const work = mkdtempSync(join(tmpdir(), "tasks-icon-"));
try {
  const set = join(work, "icon.iconset");
  mkdirSync(set);
  const jobs = join(work, "jobs.json");
  writeFileSync(jobs, JSON.stringify(ICONSET.map(([name, size]) => ({ svg: join(root, "build", "icon.svg"), out: join(set, name), size }))));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  execFileSync(electron, [join(root, "scripts", "icon-render.cjs"), jobs], { stdio: "inherit", env });
  execFileSync("iconutil", ["--convert", "icns", "--output", join(root, "build", "icon.icns"), set]);
  console.log("Made build/icon.icns");
} finally {
  rmSync(work, { recursive: true, force: true });
}
