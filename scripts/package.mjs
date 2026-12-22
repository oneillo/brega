// Makes the Mac app, release/Brega.app (or in the folder given with --out),
// from the Electron that npm installed and the code in src/, which it builds
// itself (scripts/build.mjs --shipped), whatever is in dist/. Then install it
// with the setup inside it:
//   node scripts/package.mjs
//   release/Brega.app/Contents/Resources/app/bin/setup
//
// That app takes none of the settings tests use (src/test-settings.ts). The
// tests of an installed app need one that does: with --test-build it is made
// from dist/ (./check builds it) instead, and marked TestBuild in its
// Info.plist, which the app people install never has.
//
// The app gets its name, its fixed ID and the version from package.json, the
// built files as plain files (so the connector and the command line run by
// path), the command and setup launchers, its own licence and the licence
// notices for what Electron brings (build/LICENSES.frameworks.txt), and the
// ad-hoc signature every app needs to run on Apple silicon. It is never signed
// with an Apple developer certificate or notarised: the first open goes as
// the README's "The first time you open it" says. Each build is stamped with
// the commit it was made from, which `tasks doctor` shows. A folder with no
// git of its own, such as the public copy the download is made in, is given
// its commit: `--commit <short commit>`, and git isn't asked.
//
// Adapted from Corillo's scripts/package-mac.mjs (by the same author, MIT): how
// Electron's app is copied and renamed with its helpers, Info.plist edited
// with plutil, the built files put in Resources/app, and the app signed.
// Only tools that come with macOS are used (ditto, plutil, codesign).
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_ID, APP_NAME, COMMAND } from "../src/name.ts";
import { HELPER_APP, HELPER_BUILT, HELPER_ID, HELPER_PROGRAM, USAGE_LINE } from "../src/reminders/place.ts";
import { buildStamp } from "./stamp.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const outAt = process.argv.indexOf("--out");
const out = outAt > 0 && process.argv[outAt + 1] ? resolve(process.argv[outAt + 1]) : join(root, "release");
const commitAt = process.argv.indexOf("--commit");
const givenCommit = commitAt > 0 ? (process.argv[commitAt + 1] ?? "") : undefined;
if (givenCommit !== undefined && !/^[0-9a-f]{7,40}$/.test(givenCommit)) {
  console.error(`Not a commit: "${givenCommit}". Give the short commit, as git rev-parse --short HEAD prints it.`);
  process.exit(1);
}
const APP = join(out, `${APP_NAME}.app`);
const CONTENTS = join(APP, "Contents");
const RESOURCES = join(CONTENTS, "Resources");
const OWN = join(RESOURCES, "app");
const ICON = join(root, "build", "icon.icns");

/** What dist/ must hold: the window's, Help's and Settings' files, and the programs run in Node mode. */
const BUILT = ["main.cjs", "preload.cjs", "app.js", "index.html", "help.html", "settings.html", "settings.js", "settings-preload.cjs", "style.css", "cli.cjs", "connector.cjs", "setup.cjs", "pane.cjs", HELPER_BUILT];

const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] }).toString();

/** Read an Info.plist, change it, write it back. */
function editPlist(file, change) {
  const data = JSON.parse(run("plutil", ["-convert", "json", "-o", "-", file]));
  change(data);
  const json = `${file}.json`;
  writeFileSync(json, JSON.stringify(data));
  try {
    run("plutil", ["-convert", "xml1", "-o", file, json]);
  } finally {
    rmSync(json, { force: true });
  }
}

const testBuild = process.argv.includes("--test-build");
let built = join(root, "dist");
if (!testBuild) {
  // Under the prefix ./check sweeps, in case this is killed before it removes it.
  const folder = mkdtempSync(join(tmpdir(), "tasks-test-build-"));
  process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
  built = join(folder, "dist");
  try {
    execFileSync(process.execPath, [join(root, "scripts", "build.mjs"), "--shipped", "--out", built], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  } catch {
    process.exit(1); // The build has said why.
  }
}
const missing = BUILT.filter((f) => !existsSync(join(built, f)));
if (missing.length > 0) {
  console.error(`${testBuild ? "dist/" : "The build"} is missing ${missing.join(", ")}. Build first: node scripts/build.mjs (./check does).`);
  process.exit(1);
}

// Electron's own app, copied whole. ditto keeps its links and, on the same disk, copies nothing until a file changes.
const electronBinary = createRequire(import.meta.url)("electron");
const electronApp = resolve(electronBinary, "../../..");
rmSync(APP, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
run("ditto", [electronApp, APP]);

// The app's own name and ID.
renameSync(join(CONTENTS, "MacOS", "Electron"), join(CONTENTS, "MacOS", APP_NAME));
// The commit given, else this checkout's, or "unknown" when this folder is no git checkout of its own (scripts/stamp.ts).
const stamp = givenCommit ?? buildStamp(root);
editPlist(join(CONTENTS, "Info.plist"), (p) => {
  Object.assign(p, {
    CFBundleName: APP_NAME,
    CFBundleDisplayName: APP_NAME,
    CFBundleExecutable: APP_NAME,
    CFBundleIdentifier: APP_ID,
    CFBundleShortVersionString: pkg.version,
    CFBundleVersion: pkg.version,
    BuildCommit: stamp,
    ...(testBuild ? { TestBuild: true } : {}),
    LSApplicationCategoryType: "public.app-category.productivity",
    // The line macOS shows when Brega asks for access to Reminders (the helper below asks; it has the same line).
    NSRemindersFullAccessUsageDescription: USAGE_LINE,
    NSRemindersUsageDescription: USAGE_LINE,
  });
  // Electron's sample app is left out, so its integrity record goes too.
  delete p.ElectronAsarIntegrity;
  // Electron asks for these in its own words; the app uses none of them.
  for (const key of [
    "NSMicrophoneUsageDescription",
    "NSCameraUsageDescription",
    "NSBluetoothAlwaysUsageDescription",
    "NSBluetoothPeripheralUsageDescription",
    "NSAudioCaptureUsageDescription",
  ]) {
    delete p[key];
  }
  if (existsSync(ICON)) p.CFBundleIconFile = `${APP_NAME}.icns`;
  else delete p.CFBundleIconFile;
});

// The helper programs behind the window carry the name too: Electron finds
// them by the main program's name, and Activity Monitor shows it.
const frameworks = join(CONTENTS, "Frameworks");
for (const helper of readdirSync(frameworks).filter((f) => /^Electron Helper.*\.app$/.test(f))) {
  const oldName = helper.replace(/\.app$/, "");
  const newName = oldName.replace(/^Electron/, APP_NAME);
  const kind = /\((.+)\)/.exec(oldName)?.[1];
  const dir = join(frameworks, `${newName}.app`);
  renameSync(join(frameworks, helper), dir);
  renameSync(join(dir, "Contents", "MacOS", oldName), join(dir, "Contents", "MacOS", newName));
  editPlist(join(dir, "Contents", "Info.plist"), (p) => {
    p.CFBundleName = newName;
    p.CFBundleExecutable = newName;
    p.CFBundleIdentifier = `${APP_ID}.helper${kind ? `.${kind}` : ""}`;
  });
}

// Electron's sample app and icon out; the app's own files, icon and the notices in.
rmSync(join(RESOURCES, "default_app.asar"), { force: true });
rmSync(join(RESOURCES, "electron.icns"), { force: true });
if (existsSync(ICON)) cpSync(ICON, join(RESOURCES, `${APP_NAME}.icns`));
const electronDist = dirname(electronApp);
cpSync(join(electronDist, "LICENSE"), join(RESOURCES, "LICENSE.electron.txt"));
cpSync(join(electronDist, "LICENSES.chromium.html"), join(RESOURCES, "LICENSES.chromium.html"));
// The app's own licence, and the notice for the two frameworks inside Electron that its notices don't name.
cpSync(join(root, "LICENSE"), join(RESOURCES, "LICENSE.txt"));
cpSync(join(root, "build", "LICENSES.frameworks.txt"), join(RESOURCES, "LICENSES.frameworks.txt"));

mkdirSync(OWN);
cpSync(built, join(OWN, "dist"), { recursive: true, filter: (src) => !src.endsWith(".map") && src !== join(built, HELPER_BUILT) });

// The Reminders helper (src/reminders/helper.swift), as a small app of its
// own in Contents/Helpers: a background app with no Dock icon and no window,
// under its own ID, with Brega's name and icon, so macOS shows Brega when it
// asks for access and in System Settings. The bridge starts it through open.
const helper = join(CONTENTS, "Helpers", HELPER_APP, "Contents");
mkdirSync(join(helper, "MacOS"), { recursive: true });
cpSync(join(built, HELPER_BUILT), join(helper, "MacOS", HELPER_PROGRAM));
chmodSync(join(helper, "MacOS", HELPER_PROGRAM), 0o755);
if (existsSync(ICON)) {
  mkdirSync(join(helper, "Resources"));
  cpSync(ICON, join(helper, "Resources", `${APP_NAME}.icns`));
}
const helperInfo = join(helper, "Info.plist");
writeFileSync(helperInfo, JSON.stringify({
  CFBundleDevelopmentRegion: "en",
  CFBundleExecutable: HELPER_PROGRAM,
  CFBundleIdentifier: HELPER_ID,
  CFBundleInfoDictionaryVersion: "6.0",
  CFBundleName: APP_NAME,
  CFBundleDisplayName: APP_NAME,
  CFBundlePackageType: "APPL",
  CFBundleShortVersionString: pkg.version,
  CFBundleVersion: pkg.version,
  LSMinimumSystemVersion: "13.0",
  LSUIElement: true,
  NSRemindersFullAccessUsageDescription: USAGE_LINE,
  NSRemindersUsageDescription: USAGE_LINE,
  ...(existsSync(ICON) ? { CFBundleIconFile: `${APP_NAME}.icns` } : {}),
}));
run("plutil", ["-convert", "xml1", helperInfo]);
const { name, version, description, license } = pkg;
writeFileSync(join(OWN, "package.json"), JSON.stringify({ name, productName: APP_NAME, version, description, license, main: "dist/main.cjs" }, null, 2) + "\n");

// The launchers: the command, linked into ~/.local/bin by setup, and setup itself.
const template = readFileSync(join(root, "build", "launcher.zsh"), "utf8");
const launchers = [
  [COMMAND, "cli.cjs", `The ${COMMAND} command`],
  ["setup", "setup.cjs", `Setup, which installs and uninstalls ${APP_NAME}`],
];
mkdirSync(join(OWN, "bin"));
for (const [file, entry, what] of launchers) {
  const text = template.replaceAll("@APP_NAME@", APP_NAME).replaceAll("@ENTRY@", entry).replaceAll("@WHAT@", what);
  writeFileSync(join(OWN, "bin", file), text);
  chmodSync(join(OWN, "bin", file), 0o755);
}

run("codesign", ["--force", "--deep", "--sign", "-", APP]);
run("codesign", ["--verify", "--deep", "--strict", APP]);
console.log(`Made ${APP}: ${APP_NAME} ${pkg.version}, build ${stamp}.`);
console.log(testBuild ? "It is only for the tests: it takes their settings." : `Install it with: ${join(OWN, "bin", "setup")}`);
