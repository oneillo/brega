// Stand-ins for `rex`, `claude` and `open`, in a throwaway folder, for the
// launcher's tests. Nothing here reaches the real Rex, Claude Code or any
// app: the launcher is pointed at these, and they only write down what they
// were asked.
//
// - rex keeps its sessions, tabs and panes in a file. Like Rex, it reads a
//   word before "--" that starts with "-" as an option, and refuses any the
//   launcher never gives. Opening a tab (`new`
//   or `window new`) runs the tab's command in the background, as a pane
//   would, with its output in a log file; a pane is there while its program
//   runs, and `block close` hangs it up (SIGHUP to its program and what that
//   started), as closing a pane does. It can be told to be down (Rex not
//   running) or to fail one kind of call.
// - claude writes down its arguments, environment and folder, then: exits
//   at once ("exit"), waits until released or hung up ("wait"), or does the
//   task through its tasks connector ("finish"): it starts the connector
//   from --mcp-config as Claude Code would, filling in ${VAR} from its own
//   environment, with only that config's environment, and finishes the task.
//   "finish then wait", "hand back then wait" and "hand off then wait" stay
//   at the prompt afterwards, as Claude Code does. "wait past a stop" waits
//   and doesn't stop when told to (SIGTERM), so only a kill ends it.
//   Asked for its /usage report (its last argument "/usage"), it writes that
//   down apart, then answers as Claude Code does (lines of JSON, the
//   assistant's carrying a usage_report, in the shape Claude Code printed on
//   2026-11-30), with low usage unless told otherwise: other figures, a
//   meter whose reset time has passed, no answer at all, words that aren't
//   JSON, a failing exit, or a good answer that leaves a program of its own
//   running on its output (its pid in usage-helper.pid).
// - open writes down its arguments.
// Each program the stand-ins start is stopped after the test.

import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { LaunchSetup } from "../../src/launch/index.ts";
import { WORK_FOLDER_FILE } from "../../src/launch/setup.ts";
import { removeQuietly, SCRATCH_PREFIX } from "./scratch.ts";

export const ROOT = join(import.meta.dirname, "..", "..");
const NODE = process.execPath;

const REX = String.raw`
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const here = __dirname;
const raw = process.argv.slice(2);
fs.appendFileSync(path.join(here, "rex-calls.jsonl"), JSON.stringify({ args: raw, env: process.env }) + "\n");
const mode = fs.existsSync(path.join(here, "rex-mode.json")) ? JSON.parse(fs.readFileSync(path.join(here, "rex-mode.json"), "utf8")) : {};
const stateFile = path.join(here, "rex-state.json");
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { sessions: [], panes: [], n: 0 };
const save = () => fs.writeFileSync(stateFile, JSON.stringify(state));
const cut = raw.indexOf("--");
const words = (cut < 0 ? raw : raw.slice(0, cut)).filter((w) => w !== "--autostart=false");
const run = cut < 0 ? [] : raw.slice(cut + 1);
const key = words[0] === "window" || words[0] === "block" ? words[0] + " " + words[1] : words[0];
// Like Rex, a word that starts with "-" before "--" is read as an option. The
// launcher gives only these, so any other (a task's title read as an option,
// say) fails, as an unknown one fails in Rex.
const ownOptions = ["--json", "--focus=false", "--autostart=false", "-A", "-q", "--short=false"];
for (let i = 0; i < words.length; i++) {
  if (words[i] === "-s" || words[i] === "-c") i++;
  else if (words[i].startsWith("-") && !ownOptions.includes(words[i]) && !words[i].startsWith("--window=")) {
    fs.appendFileSync(path.join(here, "rex-refused.jsonl"), JSON.stringify({ args: raw, option: words[i] }) + "\n");
    process.stderr.write("Error: unknown flag: " + words[i] + "\n");
    process.exit(1);
  }
}
if (mode.down) { process.stderr.write("Error: can't reach the Rex server\n"); process.exit(1); }
// Rex's app with its Remote Control setting off takes no actions, in Rex's own words (seen 2026-11-22).
if (mode.appOff && key === "do") { process.stderr.write("Error: Rex.app is not accepting actions. Turn on Remote Control in its Settings under Rex Server.\n"); process.exit(1); }
if ((mode.fail || []).includes(key)) { process.stderr.write("Error: the stand-in was told to fail " + key + "\n"); process.exit(1); }
const option = (name) => { const i = words.indexOf(name); return i >= 0 ? words[i + 1] : undefined; };
const id = (kind) => kind + ":stand-in-" + (++state.n);
const alive = (pane) => { if (pane.closed) return false; try { process.kill(pane.pid, 0); return true; } catch { return false; } };
function open(session, label) {
  const window = id("window");
  const block = id("block");
  const log = fs.openSync(path.join(here, "pane-" + state.n + ".log"), "a");
  const cwd = option("-c");
  const child = spawn(run[0], run.slice(1), { cwd: cwd && fs.existsSync(cwd) ? cwd : here, detached: true, stdio: ["ignore", log, log], env: process.env });
  child.unref();
  state.panes.push({ block_id: block, session_id: session, window_id: window, label, pid: child.pid, run, cwd, closed: false });
  save();
  return { window, block };
}
if (key === "ls") {
  process.stdout.write(JSON.stringify({ sessions: state.sessions }) + "\n");
} else if (key === "new") {
  const session = id("session");
  state.sessions.push({ session_id: session, label: words[1] });
  const made = open(session, (words.find((w) => w.startsWith("--window=")) || "").slice("--window=".length));
  process.stdout.write(JSON.stringify({ session_id: session, initial_windows: [{ window_id: made.window, block_ids: [made.block] }] }) + "\n");
} else if (key === "window new") {
  let label = null;
  for (let i = 2; i < words.length; i++) {
    if (words[i] === "-s" || words[i] === "-c") i++;
    else if (!words[i].startsWith("-")) label = words[i];
  }
  const made = open(option("-s"), label);
  process.stdout.write(JSON.stringify({ window_id: made.window, block_ids: [made.block] }) + "\n");
} else if (key === "window ls") {
  // A session's tabs in the order they were opened, each with its label.
  const session = option("-s");
  const windows = state.panes.filter((p) => p.session_id === session && alive(p)).map((p) => ({ window_id: p.window_id, label: p.label }));
  process.stdout.write(JSON.stringify({ session_id: session, windows }) + "\n");
} else if (key === "block ls") {
  process.stdout.write(state.panes.filter(alive).map((p) => p.block_id).join("\n") + "\n");
} else if (key === "block inspect") {
  const pane = state.panes.find((p) => p.block_id === words[2] && alive(p));
  if (!pane) { process.stderr.write("Error: no block " + words[2] + "\n"); process.exit(1); }
  process.stdout.write(JSON.stringify({ session_id: pane.session_id, block: { block_id: pane.block_id, window_id: pane.window_id } }) + "\n");
} else if (key === "block close") {
  const pane = state.panes.find((p) => p.block_id === words[2]);
  if (pane && !pane.closed) {
    pane.closed = true;
    save();
    try { process.kill(-pane.pid, "SIGHUP"); } catch {}
  }
}
`;

const CLAUDE = String.raw`
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const here = __dirname;
const args = process.argv.slice(2);
if (args[args.length - 1] === "/usage") {
  fs.appendFileSync(path.join(here, "usage-calls.jsonl"), JSON.stringify({ args, env: process.env, cwd: process.cwd(), pid: process.pid }) + "\n");
  const said = fs.existsSync(path.join(here, "usage-mode.json")) ? JSON.parse(fs.readFileSync(path.join(here, "usage-mode.json"), "utf8")) : { week: 12, fiveHours: 3 };
  if (said === "no answer") {
    setInterval(() => {}, 1000);
    return;
  }
  if (said === "garbage") {
    process.stdout.write("Welcome! Something went wrong here.\n{not json\n");
    process.exit(0);
  }
  if (said === "fails") {
    process.stderr.write("Error: not signed in\n");
    process.exit(1);
  }
  if (said === "leaves a helper") {
    const helper = spawn("/bin/sleep", ["60"], { stdio: ["ignore", "inherit", "ignore"] });
    fs.writeFileSync(path.join(here, "usage-helper.pid"), String(helper.pid));
  }
  // Reset times as Claude Code writes them (microseconds, an offset), from now.
  const at = (hours) => new Date(Date.now() + hours * 3600_000).toISOString().replace(/\.\d+Z$/, ".462680+00:00");
  const meters = typeof said === "object" ? said : { week: 12, fiveHours: 3 };
  const limits = said === "no limits" ? [] : [
    { kind: "session", group: "session", percent: meters.fiveHours, resets_at: at(meters.resetPassed === "fiveHours" ? -1 : 3), scope: null, severity: "normal", is_active: true },
    { kind: "weekly_all", group: "weekly", percent: meters.week, resets_at: at(meters.resetPassed === "week" ? -1 : 120), scope: null, severity: "normal", is_active: false },
    { kind: "weekly_scoped", group: "weekly", percent: 0, resets_at: at(120).replace(/\.\d+/, ""), scope: { model: { display_name: "Some model" }, surface: null }, severity: "normal", is_active: false },
  ];
  const report = { session: { total_cost_usd: 0, total_api_duration_ms: 0, total_duration_ms: 1274, total_lines_added: 0, total_lines_removed: 0, model_usage: {} }, rate_limits: { limits, extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null, currency: null } } };
  process.stdout.write([
    { type: "system", subtype: "init", cwd: process.cwd() },
    { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Usage" }] }, usage_report: report },
    { type: "result", subtype: "success", is_error: false },
  ].map((m) => JSON.stringify(m)).join("\n") + "\n");
  process.exit(0);
}
fs.appendFileSync(path.join(here, "claude-calls.jsonl"), JSON.stringify({ args, env: process.env, cwd: process.cwd(), pid: process.pid }) + "\n");
const mode = fs.existsSync(path.join(here, "claude-mode")) ? fs.readFileSync(path.join(here, "claude-mode"), "utf8").trim() : "exit";
const signalled = (signal) => () => {
  fs.appendFileSync(path.join(here, "claude-signals.jsonl"), JSON.stringify({ pid: process.pid, signal }) + "\n");
  process.exit(0);
};
process.on("SIGHUP", signalled("SIGHUP"));
// "wait past a stop": it writes down a SIGTERM and goes on waiting, as a claude that doesn't stop when asked.
const deaf = mode === "wait past a stop";
process.on("SIGTERM", deaf ? () => fs.appendFileSync(path.join(here, "claude-signals.jsonl"), JSON.stringify({ pid: process.pid, signal: "SIGTERM" }) + "\n") : signalled("SIGTERM"));
// "<what it does> then wait": it does that, then stays at its prompt, as Claude Code does.
const [act, then] = mode.split(" then ");
const waitAtPrompt = () => {
  const giveUp = Date.now() + 120000;
  const tick = setInterval(() => {
    if (fs.existsSync(path.join(here, "release")) || Date.now() > giveUp) { clearInterval(tick); process.exit(0); }
  }, 50);
};
const tools = {
  finish: ["finish_task", { note: "Drafted it and saved it as a draft." }],
  "hand back": ["hand_back", { reason: "The tone is your call: pick one of the three openings." }],
  "hand off": ["hand_off", { agent: "trainer" }],
};
if (act === "wait" || deaf) {
  waitAtPrompt();
} else if (tools[act]) {
  const [tool, more] = tools[act];
  const fill = (v) => String(v).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (m, name, fallback) => process.env[name] !== undefined ? process.env[name] : fallback !== undefined ? fallback : m);
  const config = JSON.parse(args[args.indexOf("--mcp-config") + 1]);
  const server = config.mcpServers.tasks;
  const env = { HOME: process.env.HOME, PATH: process.env.PATH };
  for (const [k, v] of Object.entries(server.env || {})) env[k] = fill(v);
  const ref = args[args.length - 1].match(/T-\d+/)[0];
  const child = spawn(fill(server.command), (server.args || []).map(fill), { env, stdio: ["pipe", "pipe", "inherit"] });
  const send = (m) => child.stdin.write(JSON.stringify(m) + "\n");
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      const message = JSON.parse(line);
      if (message.id === 1) {
        send({ jsonrpc: "2.0", method: "notifications/initialized" });
        send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: tool, arguments: { id: ref, ...more } } });
      } else if (message.id === 2) {
        fs.appendFileSync(path.join(here, "claude-results.jsonl"), JSON.stringify(message.result) + "\n");
        child.stdin.end();
        child.on("close", () => (then === "wait" ? waitAtPrompt() : process.exit(0)));
      }
    }
  });
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "stand-in", version: "0" } } });
}
`;

const OPEN = String.raw`
require("node:fs").appendFileSync(require("node:path").join(__dirname, "open-calls.jsonl"), JSON.stringify({ args: process.argv.slice(2) }) + "\n");
`;

export interface RexCall {
  args: string[];
  env: Record<string, string>;
}
export interface ClaudeCall {
  args: string[];
  env: Record<string, string>;
  cwd: string;
  pid: number;
}
export interface Pane {
  block_id: string;
  session_id: string;
  window_id: string;
  label: string;
  pid: number;
  run: string[];
  cwd: string;
  closed: boolean;
}

/** What the claude stand-in's /usage report says: the two meters in percent, or a way it fails. */
export type UsageMode = { week: number; fiveHours: number; resetPassed?: "week" | "fiveHours" } | "no answer" | "garbage" | "fails" | "no limits" | "leaves a helper";

export type ClaudeMode = "exit" | "wait" | "wait past a stop" | "finish" | "finish then wait" | "hand back then wait" | "hand off then wait";

export interface StandIns {
  folder: string;
  rex: string;
  claude: string;
  open: string;
  /** A folder of agent files, written fresh for the tests: writer, trainer and money-helper. */
  agents: string;
  /** Where sessions are started: a throwaway folder. */
  work: string;
  rexCalls(): RexCall[];
  /** Calls the stand-in refused because a word before "--" was an option the launcher never gives. */
  rexRefused(): { args: string[]; option: string }[];
  claudeCalls(): ClaudeCall[];
  claudeSignals(): { pid: number; signal: string }[];
  claudeResults(): any[];
  openCalls(): { args: string[] }[];
  /** Rex's sessions and panes, as the stand-in keeps them. */
  rexState(): { sessions: { session_id: string; label: string }[]; panes: Pane[] };
  /** Rex is down (not running), fails these kinds of call ("new", "window new", "block ls"...), or its app takes no actions (Remote Control off). */
  rexMode(mode: { down?: boolean; fail?: string[]; appOff?: boolean }): void;
  /**
   * What claude does: exit at once, wait until released, or finish the task
   * through its connector and exit. "... then wait": finish it, hand it back
   * or hand it to the trainer through its connector, then stay at its prompt
   * until released, hung up or told to stop, as Claude Code does. "wait
   * past a stop": wait, and write down a SIGTERM without stopping for it.
   */
  claudeMode(mode: ClaudeMode): void;
  /** What its /usage report says from now on. Low (12% of the week, 3% of the 5-hour window) until told. */
  usageMode(mode: UsageMode): void;
  /** Each time its /usage report was asked for, with its arguments, environment and folder. */
  usageCalls(): ClaudeCall[];
  /** Let every waiting claude end. */
  release(): void;
  /** A LaunchSetup with these stand-ins, the repo's own pane program and connector, and `dataFolder`. */
  setup(dataFolder: string, more?: Partial<LaunchSetup>): LaunchSetup;
  /** The environment that points the app or the tasks command at these stand-ins. */
  env(): Record<string, string>;
  /**
   * env(), for the tasks command or the app to start hand-offs on the data
   * in `dataFolder`: a hand-off never works in the home folder, so the home
   * folder is made up (this folder, which holds `work`), and a work-folder
   * file in `dataFolder` names `work`.
   */
  handoffEnv(dataFolder: string): Record<string, string>;
}

function lines<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);
}

function script(folder: string, name: string, body: string): string {
  const file = join(folder, name);
  writeFileSync(file, `#!${NODE}\n${body}`);
  chmodSync(file, 0o755);
  return file;
}

/** The agent files the tests use: written here, in plain words of their own. */
export const AGENT_FILES: Record<string, string> = {
  "writer.md": "---\nname: writer\ndescription: Drafts and edits blog posts, newsletters and essays. Use for outlines, titles, intros and reviews of writing.\n---\nYou write.\n",
  "trainer.md": "---\nname: trainer\ndescription: Strength coach for the gym. Plans training blocks and workouts around injuries, and logs lifts.\n---\nYou coach.\n",
  "money-helper.md": "---\nname: money-helper\ndescription: >\n  Money helper: budgets, savings,\n  retirement accounts, rebalancing and taxes.\n---\nYou count.\n",
};

export function standIns(t: TestContext): StandIns {
  // Its own folder, not scratchFolder(): the programs are stopped first, then the folder goes.
  const folder = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  const agents = join(folder, "agents");
  const work = join(folder, "work");
  mkdirSync(agents);
  mkdirSync(work);
  for (const [file, text] of Object.entries(AGENT_FILES)) writeFileSync(join(agents, file), text);
  const at = (name: string) => join(folder, name);
  const rex = script(folder, "rex", REX);
  const claude = script(folder, "claude", CLAUDE);
  const open = script(folder, "open", OPEN);

  const rexState = () => (existsSync(at("rex-state.json")) ? JSON.parse(readFileSync(at("rex-state.json"), "utf8")) : { sessions: [], panes: [] });
  // Whatever a pane's program started is stopped after the test, pass or fail.
  t.after(() => {
    writeFileSync(at("release"), "");
    for (const pane of rexState().panes as Pane[]) {
      try {
        process.kill(-pane.pid, "SIGKILL");
      } catch {
        // Ended already.
      }
    }
    const helper = existsSync(at("usage-helper.pid")) ? [{ pid: Number(readFileSync(at("usage-helper.pid"), "utf8")) }] : [];
    for (const call of [...lines<ClaudeCall>(at("claude-calls.jsonl")), ...lines<ClaudeCall>(at("usage-calls.jsonl")), ...helper]) {
      try {
        process.kill(call.pid, "SIGKILL");
      } catch {
        // Ended already.
      }
    }
    removeQuietly(folder);
  });

  return {
    folder,
    rex,
    claude,
    open,
    agents,
    work,
    rexCalls: () => lines(at("rex-calls.jsonl")),
    rexRefused: () => lines(at("rex-refused.jsonl")),
    claudeCalls: () => lines(at("claude-calls.jsonl")),
    claudeSignals: () => lines(at("claude-signals.jsonl")),
    claudeResults: () => lines(at("claude-results.jsonl")),
    openCalls: () => lines(at("open-calls.jsonl")),
    rexState,
    rexMode: (mode) => writeFileSync(at("rex-mode.json"), JSON.stringify(mode)),
    claudeMode: (mode) => writeFileSync(at("claude-mode"), mode),
    usageMode: (mode) => writeFileSync(at("usage-mode.json"), JSON.stringify(mode)),
    usageCalls: () => lines(at("usage-calls.jsonl")),
    release: () => appendFileSync(at("release"), ""),
    setup: (dataFolder, more = {}) => ({
      rex,
      claude,
      dataFolder,
      node: NODE,
      pane: join(ROOT, "src", "launch", "pane.ts"),
      connector: join(ROOT, "src", "connector", "main.ts"),
      open,
      agentsFolder: agents,
      workFolder: work,
      ...more,
    }),
    env: () => ({ TASKS_REX: rex, TASKS_CLAUDE: claude, TASKS_OPEN: open, TASKS_AGENTS_DIR: agents }),
    handoffEnv: (dataFolder) => {
      writeFileSync(join(dataFolder, WORK_FOLDER_FILE), `${work}\n`);
      return { TASKS_REX: rex, TASKS_CLAUDE: claude, TASKS_OPEN: open, TASKS_AGENTS_DIR: agents, HOME: folder };
    },
  };
}
