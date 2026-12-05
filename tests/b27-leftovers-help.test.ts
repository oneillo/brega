// Batch 27, Part C (S-15, S-20): Help's keys under short subheadings that say
// what the keys act on, and its contents styled as links. Before, Keys was one
// table in four groups set apart only by air, and Left Arrow had three rows
// with nothing saying they were on a row, on a tab and on the divider; the
// contents were in the accent with no underline, so they read as a list until
// pointed at. Now each group of keys has a subheading (The list, A tab, A
// task, Anywhere, The divider) over a list of its own, named by it for
// VoiceOver, the columns still lining up across them; and the contents are
// underlined, as Corillo's links are. Help stays within its cap
// (tests/words-help.test.ts). The window stays hidden.
import test from "node:test";
import assert from "node:assert/strict";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { tabKeys } from "./helpers/help-tabs.ts";
import { axTree, nodeFor } from "./helpers/access-tree.ts";
import { launchApp } from "./helpers/window.ts";
import { chooseMenu } from "./window-edit-helpers.ts";

const words = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

/** The Keys part: each subheading, and the rows of the list under it, in words. */
function groups(): { id: string; heading: string; rows: string[] }[] {
  const part = HELP_BODY.slice(HELP_BODY.indexOf('id="help-keys"'), HELP_BODY.indexOf('id="help-repeat"'));
  return [...part.matchAll(/<h3 id="([^"]+)"[^>]*>([^<]+)<\/h3>\s*<ul class="help-keys" aria-labelledby="([^"]+)">([\s\S]*?)<\/ul>/g)].map((m) => {
    assert.equal(m[3], m[1], `the list under ${m[2]} is named by it`);
    return { id: m[1]!, heading: m[2]!, rows: [...m[4]!.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((r) => words(r[1]!)) };
  });
}

test("Keys has a subheading over each group, saying what its keys act on, and every row is under one", () => {
  const all = groups();
  assert.deepEqual(
    all.map((g) => g.heading),
    ["The list", "A tab", "A task", "Anywhere", "The divider"],
  );
  const part = HELP_BODY.slice(HELP_BODY.indexOf('id="help-keys"'), HELP_BODY.indexOf('id="help-repeat"'));
  assert.equal((part.match(/<li/g) ?? []).length, all.flatMap((g) => g.rows).length, "no row outside a group");
  assert.ok(!part.includes("help-keys-group"), "groups by subheadings, not by air");
  // Left Arrow, three ways, each under where it works.
  const under = (heading: string) => all.find((g) => g.heading === heading)!.rows;
  assert.ok(under("The list").includes("Left Arrow goes to the group's name."));
  assert.ok(under("A tab").includes("Left Arrow and Right Arrow move between the tabs."));
  assert.deepEqual(under("The divider"), ["Left Arrow and Right Arrow make the list narrower or wider."], "in the words the divider's own tip uses");
  // Every key that works from anywhere in the window is under Anywhere, and Start under A task.
  // Since Batch 36, the tabs' keys as the keys table has them (Command-3 for Decisions once it is there).
  const { keys, tabs } = tabKeys();
  assert.ok(under("Anywhere").some((r) => r.startsWith(`${keys} go to ${tabs}.`)));
  assert.ok(under("Anywhere").includes("Command-Z undoes your last change."));
  assert.ok(under("A task")[0]!.startsWith("With a task open, Command-R starts"));
});

test("in Help's window the subheadings are headings, each list is named by its own, the keys line up across them, and the contents are underlined in light and dark", async (t) => {
  const { app } = await launchApp(t);
  const [help] = await Promise.all([app.waitForEvent("window"), chooseMenu(app, "help")]);
  await help.locator(".help-keys li").first().waitFor({ state: "attached" });
  const tree = await axTree(help);
  for (const g of groups()) {
    const heading = await nodeFor(help, tree, `#${g.id}`);
    assert.deepEqual([heading?.role, heading?.name, heading?.props.level], ["heading", g.heading, 3], `${g.heading}: a subheading`);
    const list = await nodeFor(help, tree, `ul[aria-labelledby="${g.id}"]`);
    assert.deepEqual([list?.role, list?.name], ["list", g.heading], `${g.heading}: its list named by it`);
  }
  for (const width of [900, 420]) {
    await app.evaluate(({ BrowserWindow }, w) => {
      const win = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes("help"))!;
      win.setContentSize(w, 640);
    }, width);
    await help.waitForFunction((w) => document.documentElement.clientWidth === w, width);
    const lines = await help.evaluate(() => {
      const rows = [...document.querySelectorAll(".help-keys li")];
      return { keys: new Set(rows.map((li) => Math.round(li.children[0]!.getBoundingClientRect().left))).size, does: new Set(rows.map((li) => Math.round(li.children[1]!.getBoundingClientRect().left))).size };
    });
    assert.deepEqual(lines, { keys: 1, does: 1 }, `${width}: one edge for every key and one for every row's words, across the groups`);
  }
  for (const dark of [false, true]) {
    await help.emulateMedia({ colorScheme: dark ? "dark" : "light" });
    const link = await help.evaluate(() => {
      const a = getComputedStyle(document.querySelector(".help-contents a")!);
      const probe = document.createElement("i");
      probe.style.color = "var(--accent-ink)";
      document.body.append(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return { line: a.textDecorationLine, colour: a.color, accent };
    });
    assert.equal(link.line, "underline", `${dark ? "dark" : "light"}: the contents are underlined`);
    assert.equal(link.colour, link.accent, `${dark ? "dark" : "light"}: still in the accent's ink`);
  }
});
