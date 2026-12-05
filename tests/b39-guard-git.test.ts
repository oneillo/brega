// Batch 39, B39-10: a run nobody watches can't write a submodule's git
// hooks or settings. Git keeps a submodule's own .git in the parent's
// .git/modules/<name>, and runs the hooks and the commands its config names
// (core.fsmonitor, say) the next time git is used there, as you, outside the
// sandbox. The guard's names (INSIDE) covered .git/hooks and .git/config at
// any depth, but not these. Tracked folders such as .husky and .githooks stay
// writable: they show in git status and git diff, as a Makefile does.
//
// The matcher reads a sandbox entry or a permission rule the way
// guard-unwatched.test.ts does (Claude Code's "How path patterns match").
import test from "node:test";
import assert from "node:assert/strict";
import { unwatchedSettings } from "../src/launch/guard.ts";

const HOME = "/Users/someone";
const WORK = `${HOME}/desk`;
const DATA = `${HOME}/Library/Application Support/app.brega.tasks`;

/** A pattern as Claude Code reads one: `**` across folders, `/**\/` any number of them (none included), `*` and `?` within one name. */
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

const sandboxCovers = (entry: string, file: string) => (/[*?]/.test(entry) ? pattern(entry).test(file) : file === entry || file.startsWith(entry + "/"));

function ruleCovers(rule: string, tool: string, file: string): boolean {
  const m = /^(\w+)\(\/(\/.+)\)$/.exec(rule);
  return m !== null && m[1] === tool && pattern(m[2]!).test(file);
}

function writable(file: string) {
  const settings = unwatchedSettings(DATA, { work: WORK, home: HOME, heartbeats: [] });
  return {
    shell: !settings.sandbox.filesystem.denyWrite.some((entry) => sandboxCovers(entry, file)),
    tools: !settings.permissions.deny.some((rule) => ruleCovers(rule, "Edit", file)),
  };
}

test("B39-10: a submodule's hooks and settings can't be written, at the top of the working folder or at any depth", () => {
  const refused = [
    `${WORK}/.git/modules/lib/hooks/post-checkout`,
    `${WORK}/.git/modules/lib/hooks`,
    `${WORK}/.git/modules/lib/config`,
    `${WORK}/.git/modules/lib/config.worktree`,
    // A submodule with a path of more than one folder, and one inside another.
    `${WORK}/.git/modules/vendor/lib/hooks/pre-commit`,
    `${WORK}/.git/modules/vendor/lib/config`,
    `${WORK}/.git/modules/lib/modules/inner/hooks/post-checkout`,
    `${WORK}/.git/modules/lib/modules/inner/config`,
    // A repo deeper in the working folder.
    `${WORK}/projects/a/.git/modules/lib/hooks/post-checkout`,
    `${WORK}/projects/a/.git/modules/lib/config`,
    `${WORK}/projects/a/.git/modules/lib/config.worktree`,
  ];
  for (const file of refused) assert.deepEqual(writable(file), { shell: false, tools: false }, `nothing covers ${file}`);
});

test("B39-10: the rest of a submodule's git folder, and tracked hook folders, stay writable", () => {
  const allowed = [
    `${WORK}/.git/modules/lib/objects/ab/cdef`,
    `${WORK}/.git/modules/lib/index`,
    `${WORK}/.git/modules/lib/HEAD`,
    `${WORK}/projects/a/.git/modules/lib/refs/heads/main`,
    `${WORK}/projects/a/lib/src/config`,
    `${WORK}/projects/a/config/hooks/x.ts`,
    `${WORK}/.husky/pre-commit`,
    `${WORK}/.githooks/pre-commit`,
  ];
  for (const file of allowed) assert.deepEqual(writable(file), { shell: true, tools: true }, file);
});

// Review B39R-1: git reads a repo's settings and hooks from the folder named
// in .git/commondir, and reads .git/config.worktree once sparse-checkout has
// been used. A run could point either at settings of its own that run a
// command (core.fsmonitor) the next time git is used there, and git status
// would show nothing. Git never writes commondir for a main repo or a
// submodule, so a run's own git use doesn't need them.
test("B39R-1: a repo's or a submodule's commondir and config.worktree can't be written, at the top of the working folder or at any depth", () => {
  const refused = [
    `${WORK}/.git/commondir`,
    `${WORK}/.git/config.worktree`,
    `${WORK}/projects/a/.git/commondir`,
    `${WORK}/projects/a/.git/config.worktree`,
    `${WORK}/.git/modules/lib/commondir`,
    `${WORK}/.git/modules/vendor/lib/commondir`,
    `${WORK}/.git/modules/lib/modules/inner/commondir`,
    `${WORK}/projects/a/.git/modules/lib/commondir`,
  ];
  for (const file of refused) assert.deepEqual(writable(file), { shell: false, tools: false }, `nothing covers ${file}`);
});

test("B39R-1: a linked worktree's own commondir and config.worktree stay writable, so a run can still use git worktree add", () => {
  const allowed = [
    `${WORK}/.git/worktrees/x/commondir`,
    `${WORK}/.git/worktrees/x/config.worktree`,
    `${WORK}/projects/a/.git/worktrees/x/commondir`,
    `${WORK}/.git/worktrees/x/HEAD`,
  ];
  for (const file of allowed) assert.deepEqual(writable(file), { shell: true, tools: true }, file);
});
