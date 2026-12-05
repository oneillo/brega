// The README and CONTRIBUTING are for a stranger, so every command they give
// must be one that exists and runs (Batch 14, item 4). Each line of a shell
// block is matched to a known command and checked. A command that is safe to
// run is run with --help; one that would install, uninstall or package
// (setup, scripts/package.mjs, anything in release/) is never run, only
// checked to be what the code makes. `tasks <command>` in the text is run
// with --help on a throwaway data folder. A new command in the README needs a
// check here, or this test fails. No network, nothing left behind.
//
// The numbers and places the README states are tied to the code too, so
// they can't drift from it.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { TOOLS } from "../src/connector/tools.ts";
import { appParts } from "../src/install/places.ts";
import { HANDOFFS_PER_DAY } from "../src/launch/handoffs.ts";
import { OWN_INTERVAL, OWN_LABEL } from "../src/launch/own-scheduler.ts";
import { SCHEDULER_WORDS } from "../src/window/settings.ts";
import { APP_ID, APP_NAME, COMMAND, CONNECTOR } from "../src/name.ts";
import { DEFAULT_KEEP } from "../src/store/copies.ts";
import { LIMITS } from "../src/store/inputs.ts";
import { timeGroup } from "../src/store/groups.ts";
import { readQuickAdd } from "../src/renderer/edit/days.ts";
import { tasks } from "./helpers/cli-run.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const README = read("README.md");
const CONTRIBUTING = read("CONTRIBUTING.md");

/** Every command line in a file's ```sh blocks, without comments. A here-document's text (from `<<EOF` to `EOF`) is the file it writes, not commands. */
function shellLines(text: string): string[] {
  const lines: string[] = [];
  for (const block of text.matchAll(/```sh\n([\s\S]*?)```/g)) {
    let until: string | null = null;
    for (const raw of block[1]!.split("\n")) {
      if (until !== null) {
        if (raw === until) until = null;
        continue;
      }
      const line = raw.replace(/#.*$/, "").trim();
      if (line) lines.push(line);
      until = /<<'?(\w+)'?$/.exec(line)?.[1] ?? null;
    }
  }
  return lines;
}

/** Where the README says setup is, in the app package.mjs makes and in the installed one. */
const BUILT_SETUP = appParts(join("release", `${APP_NAME}.app`)).setup;
const INSTALLED_SETUP = appParts(`/Applications/${APP_NAME}.app`).setup;

const runnable = (file: string) => {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** npm, beside the Node that runs this test, else the one on the PATH. */
const NPM = existsSync(join(dirname(process.execPath), "npm")) ? join(dirname(process.execPath), "npm") : "npm";

/** The check for each command a shell block may hold. */
const CHECKS: { pattern: RegExp; check: (t: TestContext) => void }[] = [
  {
    // Installs from the lock file. Only its help is run, in an empty folder, offline, with no log file.
    pattern: /^npm ci$/,
    check: (t) => {
      assert.ok(existsSync(join(ROOT, "package-lock.json")), "npm ci needs the lock file");
      const ran = spawnSync(NPM, ["ci", "--help"], {
        cwd: scratchFolder(t),
        encoding: "utf8",
        timeout: 30_000,
        env: { ...process.env, npm_config_offline: "true", npm_config_update_notifier: "false", npm_config_logs_max: "0", npm_config_fund: "false" },
      });
      assert.equal(ran.status, 0, ran.stderr);
      assert.match(ran.stdout, /npm ci/);
    },
  },
  {
    // ./check can't run inside itself: it is there, it can be run, and it does the three things the README says.
    pattern: /^\.\/check$/,
    check: () => {
      const check = join(ROOT, "check");
      assert.ok(runnable(check), "./check can be run");
      const text = readFileSync(check, "utf8");
      assert.match(text, /tsc -p \./, "it checks the types");
      assert.match(text, /node scripts\/build\.mjs/, "it builds");
      assert.match(text, /node --test/, "it runs the tests");
      // Electron 45 fetches its app the first time it is asked for, not at npm ci. On a fresh
      // npm ci, four test files at once each tried to fetch it and failed (Batch 39, the public copy).
      const fetch = text.search(/^node -e 'require\("electron"\)'/m);
      assert.ok(fetch >= 0 && fetch < text.search(/^node --test/m), "it fetches Electron's app once, before the tests");
    },
  },
  {
    // Never run: it makes release/Brega.app, with setup inside it where the README says.
    pattern: /^node scripts\/package\.mjs$/,
    check: () => {
      const text = read("scripts/package.mjs");
      assert.match(text, /join\(root, "release"\)/, "it makes the app in release/");
      assert.match(text, /\["setup", "setup\.cjs"/, "it puts setup in the app");
      assert.equal(BUILT_SETUP, `release/${APP_NAME}.app/Contents/Resources/app/bin/setup`);
    },
  },
  {
    // Never run: setup from the app just made.
    pattern: new RegExp(`^${escape(BUILT_SETUP)}$`),
    check: () => assert.ok(README.includes(BUILT_SETUP)),
  },
  {
    // Never run: setup from the app the download put in Applications. Run from there, it leaves the app in place.
    pattern: new RegExp(`^${escape(INSTALLED_SETUP)}$`),
    check: () => assert.match(read("src/install/setup.ts"), /if \(samePlace\(from\.app, to\.app\)\) return/),
  },
  {
    // Never run: setup from the installed app, to uninstall. It takes --uninstall.
    pattern: new RegExp(`^${escape(INSTALLED_SETUP)} --uninstall$`),
    check: () => assert.match(read("src/install/setup.ts"), /argv\[0\] === "--uninstall"/),
  },
];

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("every command in a shell block of the README and CONTRIBUTING is a known one, and passes its check", (t) => {
  const lines = [...shellLines(README), ...shellLines(CONTRIBUTING)];
  assert.ok(lines.length >= 5, "the README gives its commands in shell blocks");
  for (const line of lines) {
    const known = CHECKS.find((c) => c.pattern.test(line));
    assert.ok(known, `no check for "${line}": add one to this test`);
    known.check(t);
  }
});

test("every tasks command the README, CONTRIBUTING and SECURITY name runs, with --help, on a throwaway data folder", (t) => {
  const text = [README, CONTRIBUTING, read("SECURITY.md")].join("\n");
  // In code only: `tasks doctor`, `~/.local/bin/tasks doctor`, a shell block's line.
  const named = new Set([...text.matchAll(new RegExp(`(?:^|\`|/)${COMMAND} ([a-z][a-z-]*)`, "gm"))].map((m) => m[1]!));
  assert.ok(named.has("doctor") && named.has("start-handoffs"), `the README names doctor and start-handoffs (found: ${[...named].join(", ")})`);
  const data = scratchFolder(t);
  for (const command of named) {
    const ran = tasks(data, [command, "--help"]);
    assert.equal(ran.code, 0, `${COMMAND} ${command} --help: ${ran.err}`);
    assert.ok(ran.out.includes(`${COMMAND} ${command}`), `${COMMAND} ${command} is a command the help lists`);
  }
});

test("the README's Hand-offs part leads with Brega's own switch, names its file and how often it runs, and leaves any other scheduler one short note (Batch 38)", () => {
  const part = README.slice(README.indexOf("### Hand-offs"), README.indexOf("### The work folder"));
  assert.ok(part.includes(`**Turn on "${SCHEDULER_WORDS.label}" in Settings** (Command-comma)`), "the switch, by the words the window shows");
  assert.ok(part.indexOf(SCHEDULER_WORDS.label) < part.indexOf("**Any other scheduler works**"), "the switch comes first");
  assert.ok(part.includes(`\`${OWN_LABEL}.plist\` in \`~/Library/LaunchAgents\``), "its file, by the label the code gives it");
  assert.equal(OWN_INTERVAL, 30 * 60);
  assert.ok(part.includes("every 30 minutes, also while Brega is closed"));
  assert.ok(part.includes(`("${SCHEDULER_WORDS.notes.none.replace(/\.$/, "")}")`), "the row's words when nothing starts them");
  assert.ok(part.includes(`run \`~/.local/bin/${COMMAND} start-handoffs\` every 30 minutes, by its full path`), "any other scheduler: what to run and how often");
  assert.doesNotMatch(README, /<<EOF|launchctl bootstrap/, "no block to paste into Terminal any more");
  assert.match(README, /It removes the app, the `tasks` link, the connector and Brega's own launch agent for hand-offs \(if you turned it on\)/);
});

test("the first ten minutes' task lands in Today, a group open at the start, so step 3 finds it to tick (Batch 29, B29-5)", () => {
  const typed = /type `([^`]+)` and press Return/.exec(README)?.[1];
  assert.ok(typed, "step 2 gives a task to type");
  for (const day of ["2026-11-27", "2026-11-25"]) { // A Friday and a Wednesday: "fri" would land in Upcoming on one of them.
    const read = readQuickAdd(typed, day);
    assert.ok(read, `quick add reads a day in "${typed}"`);
    assert.equal(timeGroup({ status: "open", due: read.due, deferUntil: null }, day), "today");
  }
  assert.match(README, /4\. \*\*Put one off\.\*\* Add another task/, "step 4 adds a second task, as step 3 ticked the first");
});

test("the README never says Start needs a work folder: it works in the home folder until one is chosen (Batch 29, B29-4)", () => {
  assert.doesNotMatch(README, /Start and hand-offs (also )?need/);
  assert.doesNotMatch(README, /only for Start and hand-offs/);
  assert.match(README, /Until you choose one, Start works in your home folder\./);
});

test("the README's places and numbers are the code's", () => {
  // Places.
  assert.ok(README.includes(`\`~/Library/Application Support/${APP_ID}/\``), "the data folder, as the store makes it");
  assert.ok(README.includes(`\`/Applications/${APP_NAME}.app\``), "where setup installs the app");
  assert.ok(README.includes(`\`~/.local/bin/${COMMAND}\``), "where setup links the command");
  assert.ok(README.includes(`connector named \`${CONNECTOR}\``), "the connector's name");
  assert.ok(README.includes("`~/.claude/agents`"), "the agents folder");
  assert.ok(README.includes("| Where sessions work | `work-folder` in the data folder, written when you choose a folder in Settings (hand-offs need one) |"), "the work folder is chosen in Settings");
  assert.ok(!/moved out of|moved to a new folder/.test(README), "a stranger's Brega never moves its folder, so the README doesn't name one moved out of");
  assert.match(read("src/launch/agents.ts"), /join\(homedir\(\), "\.claude", "agents"\)/, "the agents folder, as the code has it");
  // The connector's tools, all of them and only them.
  const tools = TOOLS.map((tool) => tool.name);
  const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
  assert.ok(README.includes(`It has ${words[tools.length]} tools: `), "how many tools");
  const listed = /It has \w+ tools: ([^\n]+)/.exec(README)![1]!;
  assert.deepEqual([...listed.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]).sort(), [...tools].sort());
  // Numbers.
  assert.ok(README.includes(`at most ${HANDOFFS_PER_DAY} a day`), "hand-offs a day");
  assert.ok(README.includes(`add at most ${LIMITS.unwatchedTasks} tasks and write ${LIMITS.unwatchedLines} times`), "an unwatched run's limits");
  assert.ok(README.includes(`keeps the last ${DEFAULT_KEEP}`), "daily copies kept");
});

test("package.json describes the app plainly: the built app carries the description", () => {
  const pkg = JSON.parse(read("package.json")) as { description: string };
  assert.equal(pkg.description, "A small Mac to-do app with a connector for AI agents");
});
