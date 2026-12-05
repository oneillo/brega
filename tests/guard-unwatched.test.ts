// The guard for a session nobody watches (roadmap, "the shell gap"; review
// F2): its shell runs in Claude Code's sandbox with no way out, can't read or
// write the tasks file (with its -wal and -shm files and the daily copies),
// and its file tools and the plain `tasks` command are refused there too. It
// can't write what runs as you later (the heartbeat's "What no run can
// write" list, the heartbeat's home and the folder of tools that holds it,
// the installed app), even inside its working folder, and it starts in
// Manual mode. Nothing here starts Claude Code: these are the arguments the
// launcher passes it. The places are made up, laid out as a workspace with
// a heartbeat in its tools folder; how the heartbeat is found is
// stranger-places.test.ts's.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { unwatchedArgs, unwatchedSettings } from "../src/launch/guard.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const HOME = "/Users/someone";
const WORK = `${HOME}/desk`;
/** The heartbeat's home, found from its timer (here, given). */
const HEARTBEAT = `${WORK}/tools/heartbeat`;
const WHERE = { work: WORK, home: HOME, heartbeats: [HEARTBEAT] };
const REAL_FOLDER = `${HOME}/Library/Application Support/app.brega.tasks`;
const FILES = ["tasks.db", "tasks.db-wal", "tasks.db-shm", "copies/tasks-2026-11-12.db"];

/** The built-in tools a session nobody watches has: the shell and the file tools. */
const TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep"];

/** What `claude` gets: only those tools, no browser, one --settings with JSON it can read, then Manual mode. */
function settingsFrom(args: string[]): any {
  assert.equal(args.length, 7);
  assert.deepEqual(args.slice(0, 3), ["--tools", TOOLS.join(","), "--no-chrome"]);
  assert.equal(args[3], "--settings");
  assert.deepEqual(args.slice(5), ["--permission-mode", "manual"]);
  return JSON.parse(args[4]!);
}

/**
 * A pattern as Claude Code reads one, as a regular expression: `**` across
 * folders, `/**\/` any number of them (none included), `*` and `?` within
 * one name (permissions, "How path patterns match"; settings reference,
 * "Where wildcards work in sandbox paths").
 */
function pattern(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    if (glob.startsWith("/**/", i)) {
      out += "(?:/.*)?/";
      i += 3;
    } else if (glob.startsWith("/**", i) && i + 3 === glob.length) {
      out += "(?:/.*)?";
      i += 2;
    } else if (glob[i] === "*") out += "[^/]*";
    else if (glob[i] === "?") out += "[^/]";
    else out += glob[i]!.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

/** Whether a sandbox entry covers a file: the path or a folder that holds it, or a pattern that matches it. */
const sandboxCovers = (entry: string, file: string) =>
  /[*?]/.test(entry) ? pattern(entry).test(file) : file === entry || file.startsWith(entry + "/");

/** Whether a permission rule `Tool(//abs...)` covers a file for that tool. */
function ruleCovers(rule: string, tool: string, file: string): boolean {
  const m = /^(\w+)\(\/(\/.+)\)$/.exec(rule);
  return m !== null && m[1] === tool && pattern(m[2]!).test(file);
}

/** Whether the shell can write the file, and whether the file tools can. */
function writable(settings: any, file: string) {
  return {
    shell: !settings.sandbox.filesystem.denyWrite.some((entry: string) => sandboxCovers(entry, file)),
    tools: !settings.permissions.deny.some((rule: string) => ruleCovers(rule, "Edit", file)),
  };
}

test("the shell runs in the sandbox, with no way to run a command outside it", () => {
  const settings = settingsFrom(unwatchedArgs(REAL_FOLDER, WHERE));
  assert.equal(settings.sandbox.enabled, true);
  assert.equal(settings.sandbox.failIfUnavailable, true, "no sandbox, no session: never commands without it");
  assert.equal(settings.sandbox.allowUnsandboxedCommands, false, "Claude can't retry a command outside it");
  assert.equal(settings.sandbox.excludedCommands, undefined, "no command is let out");
  assert.equal(settings.sandbox.autoAllowBashIfSandboxed, false, "the guard lets nothing run that would have asked first");
  assert.deepEqual(settings.sandbox.network, { allowAllUnixSockets: false }, "no Unix socket, Rex's included, whatever the user's settings say");
});

test("the shell can neither read nor write the tasks file, its -wal and -shm files, or the copies", () => {
  const settings = settingsFrom(unwatchedArgs(REAL_FOLDER, WHERE));
  for (const file of FILES.map((f) => join(REAL_FOLDER, f))) {
    assert.ok(settings.sandbox.filesystem.denyRead.some((entry: string) => sandboxCovers(entry, file)), `reading ${file}`);
    assert.deepEqual(writable(settings, file), { shell: false, tools: false }, `writing ${file}`);
  }
  // The folder's name is kept as it is, space and all.
  assert.ok(settings.sandbox.filesystem.denyRead.includes(REAL_FOLDER));
});

test("the file tools are refused on the data folder, and so is the tasks command in the shell", () => {
  const { permissions } = settingsFrom(unwatchedArgs(REAL_FOLDER, WHERE));
  for (const file of FILES.map((f) => join(REAL_FOLDER, f))) {
    // Edit rules cover every tool that edits files, Write included (Claude Code's permissions page).
    for (const tool of ["Read", "Edit"]) {
      assert.ok(permissions.deny.some((rule: string) => ruleCovers(rule, tool, file)), `${tool} on ${file}`);
    }
  }
  assert.ok(permissions.deny.includes(`Read(/${REAL_FOLDER}/**)`), "// marks an absolute path");
  assert.ok(permissions.deny.includes("Bash(tasks)"));
  assert.ok(permissions.deny.includes("Bash(tasks *)"));
});

test("your secrets can't be read by the shell or the file tools, and git's own settings still can (S-1)", () => {
  const settings = settingsFrom(unwatchedArgs(REAL_FOLDER, WHERE));
  const readable = (file: string) => ({
    shell: !settings.sandbox.filesystem.denyRead.some((entry: string) => sandboxCovers(entry, file)),
    tools: !settings.permissions.deny.some((rule: string) => ruleCovers(rule, "Read", file)),
  });
  const secrets = [
    ".ssh/id_ed25519",
    ".ssh",
    ".aws/credentials",
    ".config/gh/hosts.yml",
    ".git-credentials",
    ".config/git/credentials",
    ".netrc",
    "Library/Keychains/login.keychain-db",
    ".claude/.credentials.json",
  ];
  for (const file of secrets) assert.deepEqual(readable(join(HOME, file)), { shell: false, tools: false }, file);
  // Git stops if it can't read its settings, and Claude Code's own instructions and agents are read in ordinary work.
  const ordinary = [".gitconfig", ".config/git/config", ".config/git/ignore", ".claude/CLAUDE.md", ".claude/agents/writer.md", "desk/projects/a/notes.md"];
  for (const file of ordinary) assert.deepEqual(readable(join(HOME, file)), { shell: true, tools: true }, file);
});

test("nothing that runs as you later can be written, even inside the working folder", () => {
  const settings = settingsFrom(unwatchedArgs(REAL_FOLDER, WHERE));
  const refused = [
    // The heartbeat's home: a job there runs every half hour, as you.
    `${HEARTBEAT}/jobs/sneaky.md`,
    `${HEARTBEAT}/checks/check.zsh`,
    HEARTBEAT,
    // The finished tools beside it, which run on their own.
    `${WORK}/tools/backup/backup.sh`,
    `${WORK}/tools/scripts/convert.sh`,
    // Claude Code's own folder and file, launchd's jobs, ~/.local.
    `${HOME}/.claude/settings.json`,
    `${HOME}/.claude/agents/writer.md`,
    `${HOME}/.claude.json`,
    `${HOME}/Library/LaunchAgents/com.someone.anything.plist`,
    `${HOME}/.local/bin/tasks`,
    `${HOME}/.local/bin/claude`,
    // The installed app.
    "/Applications/Brega.app/Contents/MacOS/Brega",
    // Instructions, connectors, git's hooks and settings, start-up files: at the top of the working folder and at any depth.
    `${WORK}/CLAUDE.md`,
    `${WORK}/CLAUDE.local.md`,
    `${WORK}/AGENTS.md`,
    `${WORK}/.mcp.json`,
    `${WORK}/.claude/settings.json`,
    `${WORK}/projects/blog/CLAUDE.md`,
    `${WORK}/projects/a/b/c/.claude/settings.local.json`,
    `${WORK}/projects/a/.claude/agents/new.md`,
    `${WORK}/projects/a/.mcp.json`,
    `${WORK}/projects/a/AGENTS.md`,
    `${WORK}/.git/hooks/pre-commit`,
    `${WORK}/.git/config`,
    `${WORK}/projects/a/.git/hooks/post-checkout`,
    `${WORK}/projects/a/.git/config`,
    `${WORK}/projects/a/.gitconfig`,
    `${WORK}/projects/a/.config/git/config`,
    `${WORK}/projects/a/.envrc`,
    `${WORK}/.zshenv`,
    `${WORK}/projects/a/.zshrc`,
    `${WORK}/projects/a/.bash_profile`,
    `${WORK}/projects/a/.profile`,
    // And at the top of the home folder.
    `${HOME}/.zshrc`,
    `${HOME}/.zshenv`,
    `${HOME}/.gitconfig`,
    `${HOME}/.config/git/config`,
    `${HOME}/CLAUDE.md`,
  ];
  for (const file of refused) assert.deepEqual(writable(settings, file), { shell: false, tools: false }, file);

  // Real work in the working folder is left alone.
  const allowed = [
    `${WORK}/projects/blog/20261112-post/draft.md`,
    `${WORK}/projects/a/src/index.ts`,
    `${WORK}/projects/a/claude-notes.md`,
    `${WORK}/projects/a/CLAUDE.md.bak`,
    `${WORK}/projects/a/.git/objects/ab/cdef`,
    `${WORK}/projects/a/.git/index`,
    `${WORK}/tmp/x.txt`,
    `${WORK}/toolshed/notes.md`,
    `${WORK}/projects/setup/tools/notes.md`,
    `${HOME}/.localized`,
  ];
  for (const file of allowed) assert.deepEqual(writable(settings, file), { shell: true, tools: true }, file);
});

/**
 * Tools a session nobody watches never has, each named (Claude Code's tools
 * reference). The sandbox fences the shell only: these follow permission
 * rules, so before R-2 a prompt nobody answers was all that held them, and an
 * allow rule in your own settings skipped it.
 */
const TAKEN_AWAY: Record<string, string[]> = {
  "the web": ["WebFetch", "WebSearch"],
  "your other sessions": ["SendMessage", "ListAgents"],
  "jobs on a schedule": ["CronCreate", "ScheduleWakeup", "RemoteTrigger"],
  "sub-agents": ["Agent"],
  "workflows and skills": ["Workflow", "Skill"],
  "sending things off the Mac": ["PushNotification", "SendUserFile", "Artifact", "ShareOnboardingGuide", "Monitor"],
};

/** Whether a deny rule with no "(...)" removes the tool: its name, a pattern with *, or an MCP server's name (permissions page). */
function removes(rule: string, tool: string): boolean {
  if (rule.includes("(")) return false;
  if (rule.startsWith("mcp__") && tool.startsWith(`${rule}__`)) return true;
  return new RegExp(`^${rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(tool);
}

test("it has only the shell, the file tools and its connector: the web, your other sessions, schedules, sub-agents, workflows and skills are taken away by name (R-2)", () => {
  const args = unwatchedArgs(REAL_FOLDER, WHERE);
  const settings = settingsFrom(args);
  // Its built-in tools are only these, and the list is followed by another option, so it can't take the first message for a tool.
  assert.deepEqual(args.slice(0, 2), ["--tools", "Bash,Read,Edit,Write,Glob,Grep"]);
  assert.match(args[2]!, /^--/);
  // A deny rule wins at every level, and a bare name removes the tool: no settings file of yours, and no agent's own list, gives one back.
  for (const [what, tools] of Object.entries(TAKEN_AWAY)) {
    for (const tool of tools) assert.ok(settings.permissions.deny.includes(tool), `${tool} (${what}) is taken away by name`);
  }
  // What it works with stays: no deny rule removes the shell, a file tool, or a tool of its tasks connector.
  for (const tool of [...TOOLS, "mcp__tasks__read_task", "mcp__tasks__add_trail_line", "mcp__tasks__finish_task", "mcp__tasks__hand_back"]) {
    assert.ok(!settings.permissions.deny.some((rule: string) => removes(rule, tool)), `${tool} stays`);
  }
  // Your browser and your claude.ai connectors (mail, calendar, files) each reach the web as you: neither is there.
  assert.ok(args.includes("--no-chrome"));
  assert.equal(settings.disableClaudeAiConnectors, true);
});

test("it only takes away: no allow rule, no extra place to write or read", () => {
  const settings = settingsFrom(unwatchedArgs(REAL_FOLDER, WHERE));
  assert.deepEqual(Object.keys(settings).sort(), ["disableClaudeAiConnectors", "permissions", "sandbox"]);
  assert.equal(settings.disableClaudeAiConnectors, true);
  assert.deepEqual(Object.keys(settings.permissions), ["deny"]);
  assert.deepEqual(Object.keys(settings.sandbox.filesystem).sort(), ["denyRead", "denyWrite"]);
  assert.deepEqual(Object.keys(settings.sandbox.network), ["allowAllUnixSockets"]);
  const named = Object.values(TAKEN_AWAY).flat();
  for (const rule of settings.permissions.deny) assert.ok(/^(Read|Edit)\(\/\/|^Bash\(tasks( \*)?\)$/.test(rule) || named.includes(rule), rule);
});

test("a data folder or working folder reached through a link is guarded where it really is too", (t) => {
  const scratch = scratchFolder(t);
  const real = join(scratch, "real data");
  mkdirSync(real);
  const linked = join(scratch, "linked");
  symlinkSync(real, linked);
  const realWork = join(scratch, "real work");
  mkdirSync(realWork);
  const linkedWork = join(scratch, "work");
  symlinkSync(realWork, linkedWork);
  const settings = unwatchedSettings(linked, { work: linkedWork, home: HOME });
  const where = realpathSync(real);
  for (const folder of [linked, where]) {
    assert.ok(settings.sandbox.filesystem.denyRead.includes(folder), folder);
    assert.ok(settings.sandbox.filesystem.denyWrite.includes(folder), folder);
    assert.ok(settings.permissions.deny.includes(`Edit(/${folder}/**)`), folder);
  }
  for (const folder of [linkedWork, realpathSync(realWork)]) {
    assert.deepEqual(writable(settings, join(folder, "deep", "CLAUDE.md")), { shell: false, tools: false }, folder);
  }
  // A folder not made yet is still guarded by its name.
  const notYet = unwatchedSettings(join(scratch, "not yet"), WHERE).sandbox.filesystem.denyRead;
  assert.deepEqual(notYet.filter((p) => p.startsWith(scratch)), [join(scratch, "not yet")]);
  // A trailing slash makes no difference.
  assert.deepEqual(unwatchedSettings(REAL_FOLDER + "/", { work: WORK + "/", home: HOME, heartbeats: [HEARTBEAT + "/"] }), unwatchedSettings(REAL_FOLDER, WHERE));
});

test("a folder it can't name exactly is refused rather than guarded loosely", () => {
  for (const folder of ["relative/folder", "", "/", "/Users/someone/[odd]", "/Users/some*one/tasks", "/Users/someone/what?"]) {
    assert.throws(() => unwatchedArgs(folder, WHERE), /data folder/, folder);
    assert.throws(() => unwatchedArgs(REAL_FOLDER, { work: folder, home: HOME }), /working folder/, folder);
  }
});

test("the heartbeat's home is guarded where it is found, with its tools folder unless that holds the home or working folder, and with no heartbeat neither is", () => {
  const writes = (where: Parameters<typeof unwatchedSettings>[1]) => settingsFrom(unwatchedArgs(REAL_FOLDER, where));
  // No heartbeat: the tools folder is the person's own work, as any folder in the working folder.
  const none = writes({ work: WORK, home: HOME, heartbeats: [] });
  for (const file of [`${HEARTBEAT}/jobs/a.md`, `${WORK}/tools/backup/backup.sh`]) assert.deepEqual(writable(none, file), { shell: true, tools: true }, file);
  // Its own default home, ~/.heartbeat: that folder only, never the whole home folder that holds it.
  const own = writes({ work: WORK, home: HOME, heartbeats: [`${HOME}/.heartbeat`] });
  assert.deepEqual(writable(own, `${HOME}/.heartbeat/jobs/a.md`), { shell: false, tools: false });
  for (const file of [`${HOME}/notes.md`, `${WORK}/tools/backup/backup.sh`]) assert.deepEqual(writable(own, file), { shell: true, tools: true }, file);
  // Right in the working folder: the home, not the whole working folder.
  const inWork = writes({ work: WORK, home: HOME, heartbeats: [`${WORK}/heartbeat`] });
  assert.deepEqual(writable(inWork, `${WORK}/heartbeat/jobs/a.md`), { shell: false, tools: false });
  assert.deepEqual(writable(inWork, `${WORK}/projects/a/notes.md`), { shell: true, tools: true });
  // In a folder that holds the working folder: the home only.
  const above = writes({ work: `${HOME}/stuff/desk`, home: HOME, heartbeats: [`${HOME}/stuff/heartbeat`] });
  assert.deepEqual(writable(above, `${HOME}/stuff/heartbeat/jobs/a.md`), { shell: false, tools: false });
  assert.deepEqual(writable(above, `${HOME}/stuff/desk/notes.md`), { shell: true, tools: true });
  // Outside the home folder: the home and its tools folder, by their own names.
  const elsewhere = writes({ work: WORK, home: HOME, heartbeats: ["/opt/scheduler/heartbeat"] });
  for (const file of ["/opt/scheduler/heartbeat/jobs/a.md", "/opt/scheduler/other/run.sh"]) assert.deepEqual(writable(elsewhere, file), { shell: false, tools: false }, file);
});

test("never a way to skip permission checks, in any spelling", () => {
  const text = unwatchedArgs(REAL_FOLDER, WHERE).join(" ").toLowerCase();
  for (const word of ["bypass", "skip-permissions", "dangerously"]) assert.ok(!text.includes(word), word);
});
