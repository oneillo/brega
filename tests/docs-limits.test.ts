// What the README, Help, SECURITY.md and CONTRIBUTING.md tell a stranger about
// the edges: how to stop a hand-off that is running, the limits of the guard
// for sessions nobody watches, what hand-offs need, a "tasks" connector that
// isn't Brega's, removing Brega by hand, and the words they use before saying
// what they mean. Each claim is tied to the code that makes it true where
// there is code to tie it to. Reads files only: nothing runs, nothing is left.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { APP_NAME, CONNECTOR } from "../src/name.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
const README = read("README.md");
const SECURITY = read("SECURITY.md");
const CONTRIBUTING = read("CONTRIBUTING.md");
const HELP = HELP_BODY.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
const LONG_DASH = String.fromCharCode(0x2014);
const part = (text: string, from: string, to: string) => {
  const start = text.indexOf(from);
  assert.ok(start >= 0, from);
  const end = text.indexOf(to, start + from.length);
  assert.ok(end > start, to);
  return text.slice(start, end);
};

test("the README and Help say how to stop a hand-off that is running, in the window's own words", () => {
  const handoffs = part(README, "### Hand-offs", "### The work folder");
  assert.ok(handoffs.includes("**To stop one that is running,** take the task back in Brega first: set Who to You, or Mark done, or Drop. Then close its Rex tab."));
  assert.ok(handoffs.includes("Closing the tab alone counts as ending unfinished, so the next run starts it again."));
  assert.ok(HELP.includes("To stop a running hand-off, set Who to You (or mark it done or drop it), then close its Rex tab. Closing the tab alone means it is tried once more."));
  // "You" is what the Who menu calls you, and "tried once more" is what the trail says of a hand-off whose tab closed.
  assert.match(read("src/renderer/edit/fields.ts"), /agentPart\("who", "Who", "You"\)/);
  assert.match(read("src/store/open.ts"), /It will be tried once more/);
});

test("the README, Help and SECURITY.md name the guard's limits: your own settings, and what a hand-off leaves in its folder", () => {
  const safety = part(README, "## Safety rules", "## For developers");
  assert.ok(safety.includes("The limits Brega knows of:"));
  assert.ok(safety.includes("- **Your own Claude Code settings still count** for sessions nobody watches."));
  assert.ok(safety.includes("So a command you let run outside the sandbox, a socket you list for it, a site you let the sandbox reach, and anything you allow without asking are open to these sessions too."));
  assert.ok(safety.includes("- **What a hand-off writes in its working folder can run** when you next use git, build or test there. Look at what it changed first, new folders included."));
  // Review B39R-1: what git status doesn't show, and the one opening left there on purpose.
  assert.ok(safety.includes("`git status` doesn't show writes inside `.git`: Brega refuses git's settings and hooks there, but leaves a linked worktree's files open, so a hand-off can use `git worktree add`."));
  assert.doesNotMatch(safety, /One limit:/, "there is more than one");
  assert.ok(HELP.includes("Your own Claude Code settings still count for a hand-off"));
  assert.ok(SECURITY.includes("the limits it knows of"));
  assert.ok(SECURITY.includes("what a hand-off writes in its working folder can run when you next use git, build or test there, so look at what it changed first, new folders included."));
  // The guard's own notes say the same: entries in your user settings still count.
  const guard = read("src/launch/guard.ts").replace(/\n\s*\/\/\s*/g, " ");
  assert.ok(guard.includes("(Entries in your own user settings still would.)"));
  assert.ok(guard.includes("A socket your own user settings list in `allowUnixSockets` would still be open"));
});

test("the README says hand-offs need Claude Code signed in with a plan, and that setup leaves a \"tasks\" connector that isn't Brega's", () => {
  const needs = part(README, "## What it needs", "## Install");
  assert.ok(needs.includes("Hand-offs also need Claude Code signed in with your Claude plan"));
  assert.ok(needs.includes("If that can't be read (Claude Code is signed out, say), every due hand-off waits, and Settings and `tasks doctor` say so."));
  const install = part(README, "## Install", "### The first time you open it");
  assert.ok(install.includes(`If Claude Code already has a connector named \`${CONNECTOR}\` that isn't ${APP_NAME}'s, setup leaves it alone, registers none, and says so.`));
  assert.ok(install.includes(`remove the other one with \`claude mcp remove ${CONNECTOR}\``));
});

test("the README's by-hand uninstall removes the connector and the link only once they are seen to be Brega's", () => {
  const steps = part(README, "**If you moved Brega to the Trash first,**", "## When something is wrong");
  const lines = steps.split("\n").filter((l) => /^\d\. /.test(l));
  assert.equal(lines.length, 4);
  const [connector, link] = lines as [string, string];
  assert.ok(connector.indexOf(`claude mcp get ${CONNECTOR}`) < connector.indexOf(`claude mcp remove ${CONNECTOR}`), "it looks before it removes");
  assert.match(connector, /inside `Brega\.app`.*If not, that connector isn't Brega's: leave it\./);
  assert.ok(link.indexOf("readlink ~/.local/bin/tasks") < link.indexOf("rm ~/.local/bin/tasks"), "it looks before it removes");
  assert.match(link, /inside `Brega\.app`.*If not, leave it\./);
  assert.match(steps, /move Brega's data folder .* to the Trash/);
});

test("a word is said before it is used: relay, the nobody-watching mark, Corillo", () => {
  const firstRelay = README.indexOf("relay");
  assert.ok(README.slice(firstRelay, firstRelay + 400).includes("a script that runs Claude Code sessions one after another, with nobody at the keyboard"), "the README says what a relay is where it first names one");
  assert.ok(README.indexOf("TASKS_NOBODY_WATCHING=1") < README.indexOf("a session marked as nobody watching") + 400, "the mark is named beside its first use");
  assert.equal(README.indexOf("Corillo, a Markdown editor"), README.indexOf("Corillo"), "Corillo is said to be a Markdown editor where the README first names it");
  assert.ok(HELP.includes("(A relay: a script that runs sessions one after another, unwatched.)"));
  assert.ok(HELP.indexOf("A relay: a script") < HELP.indexOf("as a relay or scheduled run may be"), "Help says what a relay is before its Reminders part names one again");
});

test("the README says the copy before an update keeps a waiting reminder's words too", () => {
  assert.ok(README.includes("The copy before an update holds what the file held then, until the next update that changes the file's layout."));
  assert.match(read("src/store/copies.ts"), /the\n\/\/ copy before an update \(db\.ts\) is not one of the 14, and is never removed\./);
});

test("CONTRIBUTING names Apple's command line tools, and says the planning notes the code cites aren't published", () => {
  assert.ok(CONTRIBUTING.includes("Apple's command line tools (`xcode-select --install`)"));
  assert.ok(CONTRIBUTING.includes("Those notes aren't published. The code and its tests are the record of what Brega does."));
});

test("the README and Help list \"20 nov\" among the days you may type", () => {
  assert.ok(README.includes(`A day such as "fri", "nov 20" or "20 nov" works the same`));
  assert.ok(HELP.includes("Type a day: fri, next tue, in 3 days, nov 20, 20 nov or 12/1."));
});

test("no em dashes in these files", () => {
  for (const [name, text] of [["README.md", README], ["SECURITY.md", SECURITY], ["CONTRIBUTING.md", CONTRIBUTING], ["Help", HELP_BODY]] as const) {
    assert.ok(!text.includes(LONG_DASH), name);
  }
});
