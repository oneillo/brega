// Batch 12, item 4: Help's keys as a table of two columns, as Corillo's Help
// has them: the key on the left, what it does on the right, a line under
// each row, in the order and groups Help had. Every key the menus and the
// window use is in the left column. It stays a list underneath, so each row
// reads on as one sentence, and VoiceOver is given a list of them. In Help's
// own window, hidden, at its usual width and its narrowest, the columns line
// up and nothing runs off the page.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { ALL_KEYS, keyWords } from "../src/renderer/keys/table.ts";
import { axTree, nodeFor } from "./helpers/access-tree.ts";
import { tabKeys } from "./helpers/help-tabs.ts";
import { launchApp } from "./helpers/window.ts";
import { chooseMenu } from "./window-edit-helpers.ts";

/**
 * The Keys part's rows: the keys on the left and the words on the right, as
 * written. Since Batch 27 (S-15) each group is a list of its own under a
 * subheading; a row that starts a group is marked with it.
 */
function rows(): { keys: string; does: string; group: boolean }[] {
  const part = HELP_BODY.slice(HELP_BODY.indexOf('id="help-keys"'), HELP_BODY.indexOf('id="help-repeat"'));
  const lists = [...part.matchAll(/<ul class="help-keys"[^>]*>([\s\S]*?)<\/ul>/g)];
  assert.ok(lists.length > 0, "the keys are in lists in the Keys part");
  return lists.flatMap((list) =>
    [...list[1]!.matchAll(/<li><span class="help-key">([\s\S]*?)<\/span> <span>([\s\S]*?)<\/span><\/li>/g)].map((m, i) => ({
      keys: m[1]!,
      does: m[2]!,
      group: i === 0,
    })),
  );
}

const words = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

test("every row has its keys on the left and what they do on the right, every key of the menus and the window in the left column", () => {
  const all = rows();
  const items = (HELP_BODY.slice(HELP_BODY.indexOf('id="help-keys"'), HELP_BODY.indexOf('id="help-repeat"')).match(/<li/g) ?? []).length;
  assert.equal(all.length, items, "each row is a key cell and a words cell");
  assert.ok(all.length >= 15);
  for (const r of all) {
    assert.match(r.keys, /<kbd>/, `a key on the left: ${words(r.keys)}`);
    assert.doesNotMatch(r.does, /^\s*$/, `words on the right: ${words(r.keys)}`);
  }
  const left = all.map((r) => r.keys).join(" ");
  // A key with a plain twin is there by it (the Command twins are named once, above the table, as Batch 9 has it).
  for (const key of ALL_KEYS) {
    for (const word of key.plain ? key.plain.split(" or ") : [keyWords(key.accelerator)]) assert.ok(left.includes(`<kbd>${word}</kbd>`), `${word} (${key.label}) in the left column`);
  }
  for (const word of ["T", "W", "D", "Command-Z", "Command-N", "Command-F", "Command-W", "Escape"]) assert.ok(left.includes(`<kbd>${word}</kbd>`), word);
});

// Since Batch 27 (S-15), five groups under subheadings that say what the keys act on: the list, a tab,
// a task, anywhere (the tabs' and views' Command keys with the rest), and the divider
// (tests/b27-leftovers-help.test.ts has the subheadings).
test("the rows keep Help's order, in five groups: the list, a tab, a task, anywhere, and the divider", () => {
  const all = rows();
  const firsts = all.map((r) => words(r.keys));
  assert.deepEqual(
    firsts.slice(0, 6),
    // Space and Left Arrow since Batch 13 (item 1): Space ticks, Return alone opens.
    ["Down Arrow and Up Arrow", "Return", "Escape", "Space", "Left Arrow", "In Search, Down Arrow"],
    "moving in the list first",
  );
  const groups = all.flatMap((r, i) => (r.group ? [firsts[i]] : []));
  // Anywhere starts with the tabs' keys, as the keys table has them (Batch 36: Decisions between Review and Done).
  assert.deepEqual(groups, ["Down Arrow and Up Arrow", "Left Arrow and Right Arrow", "With a task open, Command-R", tabKeys().keys, "Left Arrow and Right Arrow"]);
  assert.equal(firsts.at(-1), "Left Arrow and Right Arrow", "the divider last");
  // Each row reads on as one sentence: the key, then what it does.
  assert.equal(`${firsts[1]} ${words(all[1]!.does)}`, "Return opens the task, and again goes into its details.");
});

async function helpWindow(app: ElectronApplication): Promise<Page> {
  const [help] = await Promise.all([app.waitForEvent("window"), chooseMenu(app, "help")]);
  await help.locator(".help-keys li").first().waitFor({ state: "attached" });
  return help;
}

/** Where each row's two cells sit in Help's window, and whether the page runs wider than its window. */
const cells = (help: Page) =>
  help.evaluate(() => {
    const rows = [...document.querySelectorAll(".help-keys li")];
    const box = (el: Element) => el.getBoundingClientRect();
    return {
      keys: rows.map((li) => Math.round(box(li.children[0]!).left)),
      keysRight: rows.map((li) => Math.round(box(li.children[0]!).right)),
      does: rows.map((li) => Math.round(box(li.children[1]!).left)),
      tops: rows.map((li) => [Math.round(box(li.children[0]!).top), Math.round(box(li.children[1]!).top)]),
      line: getComputedStyle(rows[0]!).borderBottomStyle,
      wider: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });

test("in Help's window the keys and their words line up as two columns, at its usual width and its narrowest, with a line under each row; VoiceOver is given a list", async (t) => {
  const { app } = await launchApp(t);
  const help = await helpWindow(app);
  for (const width of [900, 420]) {
    await app.evaluate(({ BrowserWindow }, w) => {
      const win = BrowserWindow.getAllWindows().find((b) => b.webContents.getURL().includes("help"))!;
      win.setContentSize(w, 640);
    }, width);
    await help.waitForFunction((w) => document.documentElement.clientWidth === w, width);
    const c = await cells(help);
    assert.equal(new Set(c.keys).size, 1, `${width}: every key starts at one edge`);
    assert.equal(new Set(c.does).size, 1, `${width}: every row's words start at one edge`);
    assert.ok(c.does[0]! > Math.max(...c.keysRight) - 1, `${width}: the words to the right of every key`);
    assert.ok(c.tops.every(([k, d]) => k === d), `${width}: the two cells of a row start on one line`);
    assert.equal(c.line, "solid", "a line under each row");
    assert.equal(c.wider, false, `${width}: nothing runs off the page`);
  }
  const tree = await axTree(help);
  // Since Batch 27 (S-15), a list for each group.
  const names = await help.evaluate(() => [...document.querySelectorAll(".help-keys")].map((ul) => ul.getAttribute("aria-labelledby")));
  let items = 0;
  for (const name of names) {
    const list = await nodeFor(help, tree, `.help-keys[aria-labelledby="${name}"]`);
    assert.equal(list?.role, "list");
    items += tree.filter((n) => n.parent === list?.id && n.role === "listitem").length;
  }
  assert.equal(items, rows().length, "one item for each row");
});
