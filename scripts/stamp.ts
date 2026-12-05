// The stamp scripts/package.mjs puts on a build (Info.plist's BuildCommit),
// which `tasks doctor` shows: the commit the build was made from, marked
// "+changes" when the checkout has changes not yet committed.
//
// Only a folder that is its own git checkout (it holds .git, a folder or a
// worktree's file) is stamped with a commit. Anything else is "unknown": a
// copy with no repo, such as the public copy (scripts/public-tree.mjs), and a
// copy made inside some other repo, which would otherwise be stamped with that
// repo's commit (Batch 16, item 6).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export function buildStamp(root: string): string {
  if (!existsSync(join(root, ".git"))) return "unknown";
  const git = (args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    const head = git(["rev-parse", "--short", "HEAD"]);
    return git(["status", "--porcelain"]) ? `${head}+changes` : head;
  } catch {
    return "unknown";
  }
}
