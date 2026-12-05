// What a session nobody watches may not do, whatever it is asked (roadmap,
// Batch 1's Log, "the shell gap"; review F2):
// - reach the tasks file or the `tasks` command from its shell, where it
//   could pass for you. Its only way to the tasks is its connector.
// - write anything that runs as you later, outside every limit: Claude
//   Code's own folder and settings, launchd's jobs, ~/.local (IN_HOME), the
//   instruction, git and shell start-up files (INSIDE), a submodule's git
//   hooks and settings (IN_GIT_MODULES), a repo's .git or a
//   project's .claude the working folder is in (NO_WORK_IN), the heartbeat's home
//   and the folder of tools that holds it, each found on this Mac
//   (scheduler.ts), and the installed app.
// - read where your secrets are kept (SECRETS below).
// - start in your own permission mode: it starts in Manual (`manual`),
//   so your mode never carries over to a session nobody watches.
// - use any tool but the shell, the file tools and its own connector (the
//   retest, R-2): nothing that reaches the web, your other sessions, a
//   schedule, a sub-agent, a workflow or a skill, or sends anything off the
//   Mac. The sandbox fences the shell only; those tools follow permission
//   rules, so a prompt nobody answers was all that held them, and an allow
//   rule in your own settings (one that allows WebSearch, say)
//   skipped it.
// The launcher passes what this returns to `claude` for every session whose
// record says nobody is watching. Its working folder is the one every
// session works in (setup.ts, workFolder), so it can do real work there;
// what is listed here is refused even inside it.
//
// From Claude Code's own documentation (code.claude.com/docs, read
// 2026-11-12: "sandboxing", "settings", "settings-reference", "permissions",
// "permission-modes", "cli-reference"):
// - `--settings` takes a settings file or inline JSON, for one session. It
//   sits above the user and project settings files and below managed ones.
//   Lists (deny rules, sandbox paths) merge across them, so nothing in a
//   settings file can take these rules away, and a deny rule at any level
//   wins over every allow ("Settings precedence").
// - The sandbox wraps the shell: every command Claude runs and every program
//   those start, at the operating system's level (Seatbelt on macOS), so a
//   cleared environment, another path to the command, or a script that opens
//   the file itself are all inside it. `denyRead` and `denyWrite` block a
//   path for them; a folder's entry covers what is in it. Its paths are
//   plain: `/abs` is absolute ("Sandbox path prefixes"), and on macOS `*`
//   and `**` work in all four lists ("Where wildcards work in sandbox
//   paths"), so `<folder>/**/CLAUDE.md` is a CLAUDE.md at any depth.
// - `failIfUnavailable`: if the sandbox can't start, Claude Code exits
//   instead of running commands without it.
// - `allowUnsandboxedCommands: false`: Claude can't retry a command outside
//   the sandbox (its retry flag is ignored). From `--settings` it also makes
//   the sandbox "admin-required", so a project's settings can't add commands
//   that run outside it, or Unix sockets it may reach. (Entries in your
//   own user settings still would.)
// - Unix sockets: "unset, so the macOS sandbox blocks every Unix socket"
//   (`network.allowUnixSockets`). `allowAllUnixSockets: false` here wins over
//   a `true` in your user settings, so a sandboxed shell can't reach Rex's
//   socket and open a pane outside the sandbox. A socket your own user
//   settings list in `allowUnixSockets` would still be open: lists merge,
//   and the docs name no way to take one out.
// - The file tools (Read, Edit, Write) are outside the sandbox and follow
//   permission rules: `Read(//abs/path/**)` and `Edit(//abs/path/**)`, where
//   `//` marks an absolute path, in gitignore's syntax: `**` matches across
//   folders, and `/**/` any number of them, none included ("How path
//   patterns match"). Edit rules cover every tool that edits files, Write
//   included; a `Write(path)` rule is accepted but never matches. Claude
//   Code also adds Read deny rules to the sandbox's denyRead and Edit deny
//   rules to its denyWrite.
// - A `Bash(tasks *)` deny rule stops the plain form of the command only; the
//   docs say such rules are not a boundary. The sandbox is.
// - `--permission-mode manual` (Manual) "overrides defaultMode from settings
//   files", so the session asks before each edit and command whatever mode
//   your own sessions start in.
// - Local MCP servers (the session's own connector) and hooks run outside the
//   sandbox, with the user's full access, so the connector still reaches the
//   tasks file.
//
// The tools (read 2026-11-12: "cli-reference", "permissions",
// "tools-reference", "mcp", "chrome", and `claude --help`):
// - `--tools` "restrict[s] which built-in tools Claude can use" to the ones
//   it names; it "doesn't affect MCP tools", so the connector stays. Naming
//   Glob and Grep gives them back on macOS, where the default set leaves them
//   out. Leaving out ToolSearch makes MCP tools "load upfront instead".
// - A deny rule that is a bare tool name "removes the tool from Claude's
//   context entirely", and "if a tool is denied at any level, no other level
//   can allow it". So the tools in TAKEN_AWAY are named again as deny rules:
//   `--tools` drops every other built-in, and the deny rules hold even where
//   a list of tools could add one back (an agent's own `tools` list, which
//   the docs don't settle).
// - `--no-chrome` "Disable[s] Chrome browser integration for this session",
//   so it can't drive your browser with your sign-ins.
// - `disableClaudeAiConnectors` turns off the claude.ai connectors (mail,
//   calendar, files) that Claude Code fetches itself, "true in any settings
//   source takes precedence", and leaves servers passed with --mcp-config.
//
// This only takes away. It allows nothing, and leaves whether shell commands
// ask first to the session's other settings (autoAllowBashIfSandboxed false).

import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize, relative } from "node:path";
import { APP_NAME, COMMAND } from "../name.ts";
import { heartbeatHomes } from "./scheduler.ts";

/** The app as installed (src/install/places.ts): the program the hand-offs and every session's connector run on. */
export const INSTALLED_APP = `/Applications/${APP_NAME}.app`;

/**
 * In the home folder, whatever the working folder: Claude Code's own folder
 * and file (agents, settings, skills, instruction files), the folder of
 * launchd jobs that holds the heartbeat's timer, and ~/.local, where claude
 * and the tasks command live. The heartbeat's home, and the folder of tools
 * that holds it, come first, found on this Mac (heartbeatPlaces).
 */
export const IN_HOME = [".claude", ".claude.json", join("Library", "LaunchAgents"), ".local"];

/**
 * Names refused at the top of the working folder and at any depth inside
 * it, and at the top of the home folder: what gives instructions to an agent
 * or starts a connector, git's hooks and settings (they run commands the next
 * time git is used there), the two files that point git at other settings
 * (commondir names the folder git reads settings and hooks from, and
 * config.worktree is read once sparse-checkout has been used; review
 * B39R-1), and the shell's and direnv's start-up files (they
 * run commands the next time a shell starts there). Settings refuses a work
 * folder at any of them in the home folder (setup.ts, unwritable), and one
 * in IN_HOME (offLimits), reading these same lists.
 */
export const INSIDE = [
  ".claude",
  ".mcp.json",
  "CLAUDE.md",
  "CLAUDE.local.md",
  "AGENTS.md",
  ".git/hooks",
  ".git/config",
  ".git/commondir",
  ".git/config.worktree",
  ".gitconfig",
  ".config/git",
  ".envrc",
  ".zshenv",
  ".zprofile",
  ".zshrc",
  ".zlogin",
  ".zlogout",
  ".bashrc",
  ".bash_profile",
  ".profile",
];

/**
 * Patterns refused at the top of the working folder and at any depth inside
 * it, and nowhere else: a submodule's own hooks and settings. Git keeps a
 * submodule's .git in the parent's .git/modules/<its path>, nested ones in
 * .git/modules/<path>/modules/<path>, and runs its hooks, and a command its
 * config names (core.fsmonitor), the next time git is used there (review
 * B39-10). The rest of that folder stays writable, so git still works. These
 * hold patterns, not names, so they stay out of INSIDE, whose names Settings
 * reads as plain paths. A repo's tracked hook folders (.husky, .githooks)
 * are left open: what is written there shows in git status and git diff.
 * A linked worktree's own commondir and config.worktree, in
 * .git/worktrees/<name>, are left open too, so a run can still use git
 * worktree add; a worktree a run made is its own (review B39R-1).
 */
export const IN_GIT_MODULES = [".git/modules/**/hooks", ".git/modules/**/config", ".git/modules/**/config.worktree", ".git/modules/**/commondir"];

/**
 * Folders a work folder may not be in, at any depth below the home folder:
 * a repo's .git, whose hooks and settings run commands as you the next time
 * git is used there, and a project's .claude, which holds its agents'
 * settings, hooks and instructions. Inside the work folder INSIDE fences
 * these by name, but a work folder in one would leave it writable. So
 * Settings refuses such a folder (setup.ts, judgeWorkFolder), and the guard,
 * given one anyway, fences the whole .git or .claude it is in (heldIn).
 * Names are compared without case, as the Mac's disk compares them.
 */
export const NO_WORK_IN = [".git", ".claude"] as const;

/**
 * The outermost folder named in NO_WORK_IN that `path` is, or is in,
 * counting only folders below `home`, and which name it has. Null when there
 * is none, or `path` isn't inside `home`.
 */
export function heldIn(path: string, home: string): { folder: string; name: (typeof NO_WORK_IN)[number] } | null {
  if (!path.startsWith(`${home}/`)) return null;
  const below = path.slice(home.length + 1).split("/");
  for (const [at, part] of below.entries()) {
    const name = NO_WORK_IN.find((n) => n === part.toLowerCase());
    if (name !== undefined) return { folder: join(home, ...below.slice(0, at + 1)), name };
  }
  return null;
}

/**
 * Where your secrets are kept, from the home folder: SSH keys, cloud
 * keys, the gh login, the passwords git and curl save, the login Keychain's
 * files, and Claude Code's own login when it is kept in a file. A session
 * nobody watches can't read them: its shell has
 * no network, but it could copy a secret into its working folder, which may
 * be backed up, or into its task's notes. No task needs them. Git's own settings
 * (~/.config/git/config, ~/.gitconfig) stay readable: git reads them on every
 * run and stops if the sandbox refuses it (tried with sandbox-exec,
 * 2026-11-12), so only the file of saved passwords next to them is here.
 */
export const SECRETS = [
  ".ssh",
  ".aws",
  join(".config", "gh"),
  ".git-credentials",
  join(".config", "git", "credentials"),
  ".netrc",
  join("Library", "Keychains"),
  join(".claude", ".credentials.json"),
];

/** The built-in tools a session nobody watches has (`--tools`): the shell and the file tools. Its connector's tools come on top. */
export const WORK_TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep"];

/**
 * The built-in tools that reach past this Mac to someone or something other
 * than you, each by its name in Claude Code's tools reference: the web, your
 * other sessions, and claude.ai, where a cloud task gets your connectors.
 * None needs the shell, and some ask no permission. A session nobody watches
 * never has them (TAKEN_AWAY), and neither does a session you start on a
 * task an agent wrote (fence.ts): one list for both, so they can't drift
 * (Batch 31, review B31-R1).
 */
export const OFF_THE_MAC = [
  // The web, outside the sandbox.
  "WebFetch",
  "WebSearch",
  // Messages to your other Claude Code sessions, which run as you, on this Mac and, over Remote Control, on others and in the cloud:
  // a run nobody watches hands nothing on (spec, "Safety", rule 4).
  "SendMessage",
  "ListAgents",
  // Jobs that run later on claude.ai: a cloud scheduled task, which gets your connectors.
  "RemoteTrigger",
  // A page on claude.ai, and a shared guide.
  "Artifact",
  "ShareOnboardingGuide",
] as const;

/**
 * Tools a session nobody watches never has, each by its name in Claude
 * Code's tools reference, and why. No hand-off needs one: its work is the
 * files in its working folder, and its one way to the person is its task.
 */
export const TAKEN_AWAY = [
  ...OFF_THE_MAC,
  // Jobs that run later in the session.
  "CronCreate",
  "ScheduleWakeup",
  // Sub-agents, which may start in a looser mode of their own.
  "Agent",
  // Workflows and skills: more agents, and instructions from outside the task.
  "Workflow",
  "Skill",
  // Sending things to you off the Mac, a phone push and a file to your devices, and a watch on a web socket.
  "PushNotification",
  "SendUserFile",
  "Monitor",
];

/**
 * The file at the top of the data folder that names the folders the tasks
 * were moved out of, one full path a line (Batch 19). Each still holds every
 * task as it was before the move, so it is fenced as the data folder is,
 * until the person deletes it. Only the move writes this file, and it sits
 * in the data folder, out of reach of a session nobody watches. It can only
 * add to what is refused, never take anything away.
 */
export const FORMER_FOLDERS_FILE = "former-folders";

/**
 * The folders the former-folders file in `data` names: none when there is
 * no such file. Throws, with one plain line, when the file is there but
 * isn't a short plain file of full paths: a start is refused rather than
 * left without its fence.
 */
export function formerFolders(data: string): string[] {
  const file = join(data, FORMER_FOLDERS_FILE);
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (e) {
    if ((e as { code?: unknown }).code === "ENOENT") return [];
    throw new Error(`The list of folders your tasks moved out of (${file}) can't be read.`);
  }
  let text: string;
  try {
    const found = fstatSync(fd);
    if (!found.isFile() || found.size > 64 * 1024) throw new Error(`The list of folders your tasks moved out of (${file}) isn't a plain file.`);
    text = readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
  const folders = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  for (const folder of folders) {
    if (!isAbsolute(folder)) throw new Error(`The list of folders your tasks moved out of (${file}) holds a line that isn't a full path.`);
  }
  return folders;
}

/** The settings a session nobody watches gets, for `--settings`. */
export interface UnwatchedSettings {
  disableClaudeAiConnectors: true;
  sandbox: {
    enabled: true;
    failIfUnavailable: true;
    allowUnsandboxedCommands: false;
    autoAllowBashIfSandboxed: false;
    network: { allowAllUnixSockets: false };
    filesystem: { denyRead: string[]; denyWrite: string[] };
  };
  permissions: { deny: string[] };
}

/** Where a session nobody watches runs: its working folder, and the home folder (default: this user's). */
export interface GuardPlaces {
  work: string;
  home?: string;
  /** The heartbeat's homes. Default: found from the home folder (scheduler.ts, heartbeatHomes); none when there is no heartbeat. */
  heartbeats?: string[];
}

/**
 * The path as given, and where it really is if a link is on the way (the
 * sandbox and the permission check each look at real paths too, but naming
 * both costs nothing). Refuses a path the rules can't name exactly: one that
 * isn't absolute, the root, or one whose name holds a pattern character.
 */
function places(path: string, what: string): string[] {
  if (typeof path !== "string" || !isAbsolute(path)) {
    throw new Error(`${what} must be a full path, not "${path}".`);
  }
  const folder = normalize(path).replace(/\/+$/, "");
  if (folder === "" || /[*?[\]\\\n]/.test(folder)) {
    throw new Error(`${what}'s path can't be guarded exactly: ${path}`);
  }
  const found = [folder];
  try {
    const real = realpathSync(folder);
    if (real !== folder) found.push(real);
  } catch {
    // Not made yet: the sandbox and the permission check cover it once it is.
  }
  return found;
}

/** Whether `path` is `folder` or inside it, by any of their names (as given, and where they really are). */
const within = (path: string[], folder: string[]) => path.some((p) => folder.some((f) => p === f || p.startsWith(`${f}/`)));

/**
 * What a heartbeat's home puts out of reach: the home, where a job runs as
 * the person every half hour outside any sandbox, and the folder that holds
 * it, where finished tools run on their own too, unless that folder is the
 * home folder or the working folder, or holds either (so ~/.heartbeat
 * guards only itself), or is the top of the disk, which can't be named.
 * Each from the home folder when it is in it, as a path in the home folder
 * is named (both its names, if a link is on the way).
 */
function heartbeatPlaces(found: string, home: string[], work: string[]): string[] {
  const own = places(found, "The heartbeat's home");
  const parent = dirname(own[0]!);
  const holder = parent === "/" ? null : places(parent, "The heartbeat's folder");
  const guarded = holder === null || within(home, holder) || within(work, holder) ? [own[0]!] : [own[0]!, holder[0]!];
  return guarded.flatMap((path) => {
    const base = home.find((h) => path.startsWith(`${h}/`));
    return base === undefined ? places(path, "A guarded path") : home.flatMap((h) => places(join(h, relative(base, path)), "A guarded path"));
  });
}

/**
 * The settings for a session nobody watches: the data folder (the database
 * and its -wal, -shm and copies inside it) and each folder the tasks were
 * moved out of (formerFolders), and where it runs.
 */
export function unwatchedSettings(dataFolder: string, where: GuardPlaces): UnwatchedSettings {
  const data = [...new Set([...places(dataFolder, "The data folder"), ...formerFolders(dataFolder).flatMap((folder) => places(folder, "A folder your tasks moved out of"))])];
  const given = where.home ?? homedir();
  const home = places(given, "The home folder");
  const work = places(where.work, "The working folder");
  const heartbeats = (where.heartbeats ?? heartbeatHomes(given)).flatMap((found) => heartbeatPlaces(found, home, work));

  // A working folder in a .git or a project's .claude (NO_WORK_IN), which Settings refuses: that whole folder, by each of the home folder's names.
  const holders = work.flatMap((w) => home.flatMap((h) => heldIn(w, h)?.folder.slice(h.length + 1) ?? []));
  const held = holders.flatMap((p) => home.flatMap((h) => places(join(h, p), "A guarded path")));
  // Never written: each path, and all that is in it.
  const whole = [...new Set([...heartbeats, ...held,...IN_HOME.flatMap((p) => home.flatMap((h) => places(join(h, p), "A guarded path"))), ...places(INSTALLED_APP, "The app")])];
  // The names, at the top of the home folder, and at the top of and at any depth inside the working folder; a submodule's hooks and settings in the working folder only.
  const inWork = [...INSIDE, ...IN_GIT_MODULES];
  const named = [...new Set([...home.flatMap((h) => INSIDE.map((n) => join(h, n))), ...work.flatMap((w) => inWork.flatMap((n) => [join(w, n), `${w}/**/${n}`]))])];

  // Never read: each secret, and all that is in it.
  const secrets = [...new Set(SECRETS.flatMap((p) => home.flatMap((h) => places(join(h, p), "A secret's path"))))];

  const writes = [...new Set([...data, ...whole, ...named])];
  return {
    disableClaudeAiConnectors: true,
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: false,
      network: { allowAllUnixSockets: false },
      // A sandbox entry for a folder covers what is in it; one with ** in it is a pattern, so its contents get their own.
      filesystem: { denyRead: [...data, ...secrets], denyWrite: [...writes, ...named.map((p) => `${p}/**`)] },
    },
    permissions: {
      deny: [
        ...data.map((folder) => `Read(/${folder}/**)`),
        ...secrets.flatMap((p) => [`Read(/${p})`, `Read(/${p}/**)`]),
        ...writes.flatMap((p) => [`Edit(/${p})`, `Edit(/${p}/**)`]),
        `Bash(${COMMAND})`,
        `Bash(${COMMAND} *)`,
        ...TAKEN_AWAY,
      ],
    },
  };
}

/**
 * The arguments to add to `claude` for a session nobody watches: only the
 * shell and the file tools, no browser, the settings above, and Manual mode,
 * whatever mode your own sessions start in. `--tools` takes a list, so
 * another option follows it.
 *
 * The modes were checked against Claude Code 2.1.323 on 2026-11-12 with
 * `claude --help`: it lists `manual` as the mode's name. `default`, used
 * before, is still taken but no longer listed (review M-24).
 */
export function unwatchedArgs(dataFolder: string, where: GuardPlaces): string[] {
  return ["--tools", WORK_TOOLS.join(","), "--no-chrome", "--settings", JSON.stringify(unwatchedSettings(dataFolder, where)), "--permission-mode", "manual"];
}
