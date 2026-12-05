// Settings refuses a work folder where a session nobody watches can't write
// (roadmap Batch 29, item 2; review/make-better-4.md, R-4). Before, a folder
// at ~/.config/git or ~/.git/hooks was accepted, and then every write a
// session made there was refused by the guard.
// - Both folders, a folder deep inside each, and each reached through a link
//   or through "..", are refused, in plain words that say what the folder
//   holds and that agents can't write there.
// - Every kind of folder accepted before is still accepted.
// - The fence is written once: every place in the home folder the guard
//   refuses to write is refused by Settings' judge, read from the guard's own
//   output, so a place added to the guard can't leave Settings behind.
// Batch 30, item 2: a folder in a repo's .git, its hooks among them, or in a
// project's .claude is refused too, at any depth, and the guard fences that
// whole folder if it is given one anyway. A project that holds one is still
// accepted.
// Made-up homes in throwaway folders; nothing of the owner's is read.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { INSIDE, unwatchedSettings } from "../src/launch/guard.ts";
import { judgeWorkFolder } from "../src/launch/setup.ts";
import { chooseWorkFolder, shownFolder, type Picker } from "../src/main/work-folder.ts";
import { refusalWords } from "../src/window/settings.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { likeOwners, stranger, WORKSPACE, type MadeUpMac } from "./stranger-macs.ts";

const pick =
  (folder: string): Picker =>
  async () =>
    folder;

function madeUp(t: TestContext) {
  const mac = stranger(scratchFolder(t));
  for (const folder of [join(mac.home, ".config", "git", "deep", "er"), join(mac.home, ".git", "hooks", "deep", "er")]) mkdirSync(folder, { recursive: true });
  return mac;
}

test("Settings refuses ~/.config/git and ~/.git/hooks, a folder deep inside each, and each through a link, in plain words", async (t) => {
  const h = madeUp(t);
  symlinkSync(join(h.home, ".config", "git"), join(h.home, "git-link"));
  symlinkSync(join(h.home, ".git", "hooks"), join(h.home, "hooks-link"));
  const words = "can't be used: it holds files that run commands as you, like git's settings and hooks, so agents can't write there. Nothing was changed.";
  for (const folder of [
    join(h.home, ".config", "git"),
    join(h.home, ".config", "git", "deep", "er"),
    join(h.home, ".git", "hooks"),
    join(h.home, ".git", "hooks", "deep", "er"),
    join(h.home, "git-link"),
    join(h.home, "git-link", "deep"),
    join(h.home, "hooks-link"),
  ]) {
    const choice = await chooseWorkFolder({ data: h.data, home: h.home }, pick(folder));
    assert.equal(choice.outcome, "refused", folder);
    assert.equal(choice.message, refusalWords("unwritable", shownFolder(folder, h.home)), folder);
    assert.equal(choice.message, `${shownFolder(folder, h.home)} ${words}`, folder);
    assert.equal(choice.folder, null, `${folder}: nothing was kept`);
  }
  // A line written by hand, with ".." on the way: the same judge, the same answer.
  for (const line of ["~/Documents/../.config/git", "~/.config/./git/deep", `${h.home}/.git/hooks/../hooks`]) {
    mkdirSync(join(h.home, "Documents"), { recursive: true });
    assert.deepEqual(judgeWorkFolder(line, h.data, h.home), { refused: "unwritable" }, line);
  }
});

test("every kind of folder accepted before is still accepted, but one in a .git or a project's .claude, ~/.config and a project holding a .git included", async (t) => {
  const h = madeUp(t);
  const accepted = [
    join(h.home, "Documents"),
    join(h.home, "Documents", "Projects", "deep"),
    join(h.home, "desk"),
    join(h.home, "notes (old)"),
    join(h.home, "Library", "Mobile Documents"),
    join(h.home, ".config"),
    join(h.home, ".config", "other-tool"),
    join(h.home, "repo", ".config", "git"),
    // A project that holds a .git or a .claude: only a folder inside one is refused.
    join(h.home, "code", "app"),
    join(h.home, "code", "app", "src"),
    join(h.home, "code", "app", ".github"),
    join(h.home, "code", "app.git-notes"),
    join(h.home, "code", ".claude-old"),
    join(h.home, "code", "git"),
    join(h.home, "code", "claude"),
  ];
  for (const folder of [join(h.home, "code", "app", ".git", "hooks"), join(h.home, "code", "app", ".claude")]) mkdirSync(folder, { recursive: true });
  for (const folder of accepted) mkdirSync(folder, { recursive: true });
  symlinkSync(join(h.home, "Documents"), join(h.home, "docs-link"));
  for (const folder of [...accepted, join(h.home, "docs-link")]) {
    const choice = await chooseWorkFolder({ data: h.data, home: h.home }, pick(folder));
    assert.deepEqual(choice, { outcome: "chosen", message: null, folder: shownFolder(folder, h.home) }, folder);
  }
  // The home folder itself was refused before, and still is, for its own reason.
  assert.deepEqual(judgeWorkFolder(h.home, h.data, h.home), { refused: "home" });
});

test("Settings refuses a folder in a repo's .git or a project's .claude, at any depth and through a link, in plain words", async (t) => {
  const h = madeUp(t);
  const app = join(h.home, "code", "app");
  for (const folder of [join(app, ".git", "hooks", "deep"), join(app, ".git", "objects"), join(app, ".claude", "agents", "deep"), join(h.home, "code", "lib", ".Git", "info")]) mkdirSync(folder, { recursive: true });
  symlinkSync(join(app, ".git"), join(h.home, "git-dir-link"));
  symlinkSync(join(app, ".claude"), join(h.home, "claude-link"));
  const inGit = "can't be used: it is a .git folder or inside one, where git keeps files that run commands as you, so agents can't write there. Nothing was changed.";
  const inClaude = "can't be used: it is a project's .claude folder or inside one, which holds its agents' settings and instructions, so agents can't write there. Nothing was changed.";
  const cases: [string, "git-folder" | "claude-folder", string][] = [
    [join(app, ".git"), "git-folder", inGit],
    [join(app, ".git", "hooks"), "git-folder", inGit],
    [join(app, ".git", "hooks", "deep"), "git-folder", inGit],
    [join(app, ".git", "objects"), "git-folder", inGit],
    [join(h.home, ".git"), "git-folder", inGit],
    [join(h.home, "code", "lib", ".Git", "info"), "git-folder", inGit],
    [join(h.home, "git-dir-link"), "git-folder", inGit],
    [join(h.home, "git-dir-link", "hooks"), "git-folder", inGit],
    [join(app, ".claude"), "claude-folder", inClaude],
    [join(app, ".claude", "agents", "deep"), "claude-folder", inClaude],
    [join(h.home, "claude-link"), "claude-folder", inClaude],
    [join(h.home, "claude-link", "agents"), "claude-folder", inClaude],
  ];
  for (const [folder, why, words] of cases) {
    const choice = await chooseWorkFolder({ data: h.data, home: h.home }, pick(folder));
    assert.equal(choice.outcome, "refused", folder);
    assert.equal(choice.message, refusalWords(why, shownFolder(folder, h.home)), folder);
    assert.equal(choice.message, `${shownFolder(folder, h.home)} ${words}`, folder);
    assert.equal(choice.folder, null, `${folder}: nothing was kept`);
  }
  // A line written by hand, with ".." on the way: the same judge, the same answer.
  mkdirSync(join(h.home, "Documents"), { recursive: true });
  for (const [line, why] of [
    ["~/Documents/../code/app/.git/hooks", "git-folder"],
    ["~/code/app/src/../.git/./objects", "git-folder"],
    [`${app}/.claude/agents/..`, "claude-folder"],
  ] as const) {
    mkdirSync(join(app, "src"), { recursive: true });
    assert.deepEqual(judgeWorkFolder(line, h.data, h.home), { refused: why }, line);
  }
  // Claude Code's own folder in the home folder stays refused as a place agents are kept out of.
  mkdirSync(join(h.home, ".claude", "agents"), { recursive: true });
  for (const folder of [join(h.home, ".claude"), join(h.home, ".claude", "agents")]) assert.deepEqual(judgeWorkFolder(folder, h.data, h.home), { refused: "fenced" }, folder);
});

test("the guard, given a work folder in a .git or a project's .claude anyway, fences that whole folder", (t) => {
  const h = madeUp(t);
  const app = join(h.home, "code", "app");
  for (const folder of [join(app, ".git", "hooks"), join(app, ".claude", "agents")]) mkdirSync(folder, { recursive: true });
  symlinkSync(join(app, ".git"), join(h.home, "git-dir-link"));
  for (const [work, fenced] of [
    [join(app, ".git", "hooks"), join(app, ".git")],
    [join(app, ".git"), join(app, ".git")],
    [join(app, ".claude", "agents"), join(app, ".claude")],
    // Through a link: the .git it leads to, by its name in the home folder.
    [join(h.home, "git-dir-link", "hooks"), join(app, ".git")],
  ] as const) {
    const { sandbox, permissions } = unwatchedSettings(h.data, { work, home: h.home });
    assert.ok(sandbox.filesystem.denyWrite.includes(fenced), `${work}: ${fenced} can't be written`);
    assert.ok(permissions.deny.includes(`Edit(/${fenced}/**)`), `${work}: ${fenced} can't be edited`);
    assert.ok("refused" in judgeWorkFolder(work, h.data, h.home), `${work}: Settings refuses it too`);
  }
  // A project that holds a .git: the repo's own folder isn't fenced whole, only its hooks and settings by name.
  const plain = unwatchedSettings(h.data, { work: app, home: h.home }).sandbox.filesystem.denyWrite;
  assert.ok(!plain.includes(join(app, ".git")));
  assert.ok(plain.includes(join(app, ".git", "hooks")));
});

/** Every plain path in the home folder the guard won't let a session write, but the names it fences inside the work folder. */
function guardedInHome(mac: MadeUpMac, work: string): string[] {
  const settings = unwatchedSettings(mac.data, { work, home: mac.home });
  const inWork = new Set(INSIDE.map((name) => join(work, name)));
  return settings.sandbox.filesystem.denyWrite.filter((p) => !p.includes("*") && p.startsWith(`${mac.home}/`) && !inWork.has(p));
}

test("the fence is written once: every place in the home folder the guard won't let a session write, Settings refuses", (t) => {
  const owners = likeOwners(scratchFolder(t));
  const plain = stranger(scratchFolder(t));
  mkdirSync(join(plain.home, "desk"));
  for (const [mac, work] of [
    [owners, join(owners.home, WORKSPACE)],
    [plain, join(plain.home, "desk")],
  ] as const) {
    const guarded = guardedInHome(mac, work);
    // The guard's own list, read whole: each of its names is there.
    for (const name of INSIDE) assert.ok(guarded.includes(join(mac.home, name)), `the guard fences ~/${name}`);
    for (const place of guarded) {
      for (const folder of [place, join(place, "inside")]) {
        mkdirSync(folder, { recursive: true });
        const judged = judgeWorkFolder(folder, mac.data, mac.home);
        assert.ok("refused" in judged, `${folder}: the guard won't let a session write there, so Settings refuses it`);
      }
    }
  }
  // INSIDE's names other than Claude Code's folder are refused as unwritable, not as missing or another reason.
  for (const name of INSIDE.filter((n) => n !== ".claude")) {
    assert.deepEqual(judgeWorkFolder(join(plain.home, name), plain.data, plain.home), { refused: "unwritable" }, name);
  }
});
