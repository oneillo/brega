// Builds the app into dist/: the main process, the window's bridge, the
// window's own code and page, Help's page, Settings' page with its own code
// and bridge, and the three programs the app's own runtime
// runs in Node mode: the command line (cli.cjs), the connector
// (connector.cjs) and setup (setup.cjs, which installs and uninstalls it).
// `./check` runs it before the tests; scripts/package.mjs puts dist/ in the app.
// It also compiles the Reminders helper (src/reminders/helper.swift) with
// Apple's Swift compiler into dist/reminders-helper, which packaging wraps in
// an app of its own inside Brega.app. It is compiled, never run, here.
//
// In the repo, bin/tasks and the tests still run the command line and the
// connector from src/ on Homebrew's Node.
//
//   node scripts/build.mjs                          into dist/
//   node scripts/build.mjs --shipped --out <folder> as the app people install,
//                                                   which scripts/package.mjs runs
//
// The build in dist/ takes the settings tests and trial runs use
// (src/test-settings.ts). With --shipped, src/test-settings.shipped.ts goes in
// that file's place in every program, so the code that reads them isn't in
// the build at all (security review, W-10), and the build is refused if a
// setting's name is still in it.
import { build } from "esbuild";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { TEST_ONLY } from "../src/test-settings.ts";
import { noTestSettings } from "./no-test-settings.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shipped = process.argv.includes("--shipped");
const outAt = process.argv.indexOf("--out");
if (shipped !== outAt > 0 || (shipped && !process.argv[outAt + 1])) {
  console.error("Give --shipped and --out <folder> together, or neither.");
  process.exit(1);
}
// Never dist/ for the shipped build, nor any folder already there: the tests run what is in dist/.
const dist = shipped ? resolve(process.argv[outAt + 1]) : join(root, "dist");
const src = (path) => join(root, "src", path);

if (shipped && existsSync(dist)) {
  console.error(`${dist} is already there. Name a new folder for the shipped build.`);
  process.exit(1);
}
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const common = { bundle: true, sourcemap: true, logLevel: "warning", absWorkingDir: root, plugins: shipped ? [noTestSettings] : [] };
const node = { ...common, platform: "node", format: "cjs", target: "node24", external: ["electron"] };
// The scene in the empty pane is an SVG file, bundled as text (src/renderer/shell/scene.ts).
const browser = { ...common, platform: "browser", format: "iife", target: "chrome140", loader: { ".svg": "text" } };

// The Reminders helper: Apple's Swift compiler, for this Mac's kind of chip and
// the oldest macOS the app runs on (Electron's own). About a second once the
// compiler has its own cache (it keeps it in the Mac's cache folder).
async function reminderHelper() {
  const arch = process.arch === "arm64" ? "arm64" : "x86_64";
  const args = ["swiftc", "-O", "-target", `${arch}-apple-macos13.0`, "-o", join(dist, "reminders-helper"), src("reminders/helper.swift")];
  try {
    await promisify(execFile)("/usr/bin/xcrun", args, { cwd: root, maxBuffer: 16 * 1024 * 1024 });
  } catch (error) {
    const said = `${error.stderr ?? ""}`.trim() || error.message;
    throw new Error(`The Reminders helper (src/reminders/helper.swift) didn't compile. It needs Apple's command line tools (xcode-select --install).\n${said}`);
  }
}

await Promise.all([
  reminderHelper(),
  build({ ...node, entryPoints: [src("main/main.ts")], outfile: join(dist, "main.cjs") }),
  build({ ...node, entryPoints: [src("preload/preload.ts")], outfile: join(dist, "preload.cjs") }),
  build({ ...browser, entryPoints: [src("renderer/shell/app.ts")], outfile: join(dist, "app.js") }),
  // Settings' own window (src/main/settings.ts): its bridge and its page's script.
  build({ ...node, entryPoints: [src("preload/settings.ts")], outfile: join(dist, "settings-preload.cjs") }),
  build({ ...browser, entryPoints: [src("renderer/settings/settings.ts")], outfile: join(dist, "settings.js") }),
  build({ ...node, entryPoints: [src("cli/main.ts")], outfile: join(dist, "cli.cjs") }),
  build({ ...node, entryPoints: [src("connector/main.ts")], outfile: join(dist, "connector.cjs") }),
  build({ ...node, entryPoints: [src("install/setup.ts")], outfile: join(dist, "setup.cjs") }),
  // The program in a started session's Rex pane (src/launch/pane.ts).
  build({ ...node, entryPoints: [src("launch/pane.ts")], outfile: join(dist, "pane.cjs") }),
]);

// The shipped build names no test setting, but for the four it stops at
// (src/refused-settings.ts), of which the window's program stops at one: the
// data folder.
if (shipped) {
  const { dataDir, ...notTheFolder } = TEST_ONLY;
  const { apps, bin, claude, ...ignored } = notTheFolder;
  for (const file of readdirSync(dist).filter((f) => /\.c?js$/.test(f))) {
    const text = readFileSync(join(dist, file), "utf8");
    const named = Object.values(file === "main.cjs" ? notTheFolder : ignored).filter((name) => text.includes(name));
    if (named.length > 0) throw new Error(`The shipped build still names ${named.join(", ")} in ${file}: read it through src/test-settings.ts.`);
  }
}

// Only the app's own script may run in its window. For a page loaded from a
// file, "scripts from this site" would let in any script file on the disk,
// so the page's rule names its one script by the hash of its contents, and
// the script tag carries the same hash. The same for Settings' page.
function pageWithItsScript(page, script) {
  const hash = `sha256-${createHash("sha256").update(readFileSync(join(dist, script))).digest("base64")}`;
  const name = page.split("/").pop();
  let html = readFileSync(src(page), "utf8");
  const rule = "script-src 'self'";
  const tag = `<script src="${script}">`;
  if (!html.includes(rule)) throw new Error(`${name} has no ${rule} to replace`);
  if (!html.includes(tag)) throw new Error(`${name} has no ${tag}`);
  html = html.replace(rule, `script-src '${hash}'`).replace(tag, `<script src="${script}" integrity="${hash}">`);
  writeFileSync(join(dist, name), html);
}
pageWithItsScript("renderer/shell/index.html", "app.js");
pageWithItsScript("renderer/settings/settings.html", "settings.js");

// Help's own window (src/main/help.ts) runs no script: its title and words
// (page.ts, run here by Node) are put into its page now.
const { HELP_TITLE, HELP_BODY } = await import(pathToFileURL(src("renderer/help/page.ts")).href);
let help = readFileSync(src("renderer/help/help.html"), "utf8");
const words = { "<!-- help-title -->": HELP_TITLE.replace(/&/g, "&amp;").replace(/</g, "&lt;"), "<!-- help-body -->": HELP_BODY };
for (const [mark, text] of Object.entries(words)) {
  if (!help.includes(mark)) throw new Error(`help.html has no ${mark}`);
  help = help.replace(mark, () => text);
}
writeFileSync(join(dist, "help.html"), help);

// One stylesheet: the shell's first, then each part's own (lists, editing, links, start, trail, agents, decisions, help, settings).
const read = new Set();
const styles = ["shell", "lists", "edit", "links", "start", "trail", "agents", "decisions", "help", "settings"].flatMap((part) => {
  const folder = src(`renderer/${part}`);
  if (!existsSync(folder)) return [];
  const files = readdirSync(folder).filter((f) => f.endsWith(".css")).sort();
  if (part === "shell") files.sort((a, b) => (a === "style.css" ? -1 : b === "style.css" ? 1 : 0));
  return files.map((f) => (read.add(join(folder, f)), readFileSync(join(folder, f), "utf8")));
});
// A stylesheet anywhere else would be left out without a word: stop instead.
// The order above matters (later rules win), so a new part goes in the list by hand.
const left = readdirSync(src("renderer"), { recursive: true })
  .filter((f) => f.endsWith(".css"))
  .map((f) => join(src("renderer"), f))
  .filter((f) => !read.has(f));
if (left.length > 0) {
  console.error(`The build reads stylesheets only from the folders it names in scripts/build.mjs, and not ${left.map((f) => f.slice(root.length + 1)).join(", ")}. Move it into one of them, or add its folder to the list there.`);
  process.exit(1);
}
writeFileSync(join(dist, "style.css"), styles.join("\n"));
