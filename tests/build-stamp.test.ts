// The stamp a build carries (scripts/stamp.ts): its commit when it is made
// from its own git checkout, "unknown" when it isn't, even inside another
// repo (Batch 16, item 6). The repos here are throwaway ones, made with a
// made-up identity and none of this Mac's git settings.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildStamp } from "../scripts/stamp.ts";
import { scratchFolder } from "./helpers/scratch.ts";

const ROOT = join(import.meta.dirname, "..");

/** git with none of this Mac's settings: no global or system config, so no hooks, signing or name of anyone's. */
const ISOLATED = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: ISOLATED, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** A throwaway repo with one commit, by a made-up author, and no remote. */
function throwawayRepo(folder: string): string {
  git(folder, "init", "-q");
  writeFileSync(join(folder, "a.txt"), "a\n");
  git(folder, "add", "a.txt");
  git(folder, "-c", "user.name=Stand-in", "-c", "user.email=stand-in@example.invalid", "commit", "-q", "-m", "one");
  return git(folder, "rev-parse", "--short", "HEAD");
}

test("a folder that is no repo, as the public copy is, is stamped unknown", (t) => {
  const folder = scratchFolder(t);
  writeFileSync(join(folder, "package.json"), "{}\n");
  assert.equal(buildStamp(folder), "unknown");
});

test("its own checkout is stamped with its commit, and +changes while something is not yet committed", (t) => {
  const repo = scratchFolder(t);
  const head = throwawayRepo(repo);
  assert.match(head, /^[0-9a-f]{7,}$/);
  assert.equal(buildStamp(repo), head);
  writeFileSync(join(repo, "a.txt"), "changed\n");
  assert.equal(buildStamp(repo), `${head}+changes`);
});

test("a copy made inside some other repo is stamped unknown, not with that repo's commit", (t) => {
  const outer = scratchFolder(t);
  throwawayRepo(outer);
  const copy = join(outer, "copy");
  mkdirSync(copy);
  writeFileSync(join(copy, "package.json"), "{}\n");
  assert.equal(buildStamp(copy), "unknown");
});

test("this checkout, when it is one, is stamped with its own commit", () => {
  if (!existsSync(join(ROOT, ".git"))) return assert.equal(buildStamp(ROOT), "unknown");
  assert.match(buildStamp(ROOT), new RegExp(`^${git(ROOT, "rev-parse", "HEAD").slice(0, 7)}[0-9a-f]*(\\+changes)?$`));
});

/** Run scripts/package.mjs into a throwaway folder (./check has built dist/ first). */
function packageInto(out: string, ...args: string[]) {
  return spawnSync(process.execPath, [join(ROOT, "scripts", "package.mjs"), "--out", out, ...args], { encoding: "utf8", timeout: 120_000 });
}

test("a build given its commit, as the download's is from the public copy, is stamped with it and git isn't asked", (t) => {
  const out = scratchFolder(t);
  const ran = packageInto(out, "--commit", "abc1234");
  assert.equal(ran.status, 0, ran.stderr);
  const info = execFileSync("/usr/bin/plutil", ["-extract", "BuildCommit", "raw", join(out, "Brega.app", "Contents", "Info.plist")], { encoding: "utf8" }).trim();
  assert.equal(info, "abc1234");
});

test("a commit that isn't one is refused, and no app is made", (t) => {
  const out = scratchFolder(t);
  for (const bad of ["", "abc1234+changes", "unknown", "--out"]) {
    const ran = packageInto(out, "--commit", bad);
    assert.equal(ran.status, 1, `"${bad}" is refused`);
    assert.match(ran.stderr, /Not a commit/);
    assert.equal(existsSync(join(out, "Brega.app")), false);
  }
});
