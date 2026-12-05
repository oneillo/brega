// Links in an open task's notes, and the buttons for what it is about, in the
// real app with its window hidden (Batch 9, item 8). A throwaway home holds
// the files, a folder stands in for Corillo, and a stand-in for `open` only
// writes down what it was asked: nothing real opens.
//
// - The notes show their links; each link's text is exactly where it goes,
//   and its tooltip says so whole. A click on one opens it, and nothing else.
// - A click elsewhere on the notes (or Return) goes to the box to type in,
//   holding the notes exactly; what the person types is kept as typed, and the
//   links show again when they leave.
// - A link alone on its line gets a button under the title, above the
//   settings, with where it goes beside it, whole; at most three.
// - A task waiting for the person's OK shows no links and no buttons until approved.
// - A file that changed since the notes were drawn is refused at the click,
//   in plain words.
// - The buttons fit a narrow pane.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import type { ElectronApplication, Page } from "playwright-core";
import type { Store } from "../src/store/index.ts";
import { standIns, type StandIns } from "./helpers/launch-standins.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { middleOf, unwatchedRun } from "./security-window-helpers.ts";
import { SETTLE_MS } from "../src/renderer/waiting/index.ts";
import { chooseMenu, CLI, command, notice, noticeSays, openTask, storeHas, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

interface Running {
  app: ElectronApplication;
  page: Page;
  store: Store;
  stand: StandIns;
  home: string;
  corillo: string;
}

/** The app, hidden, with a home of its own holding a few files, Corillo standing in, and `open` a stand-in. */
async function start(t: TestContext, prepare: (store: Store, home: string) => void): Promise<Running> {
  const stand = standIns(t);
  const home = scratchFolder(t);
  mkdirSync(join(home, "docs", "My Notes"), { recursive: true });
  writeFileSync(join(home, "docs", "new-lease-spec.md"), "# Spec\n");
  writeFileSync(join(home, "docs", "My Notes", "plan for 2027.md"), "# Plan\n");
  writeFileSync(join(home, "docs", "report.pdf"), "%PDF-1.4\n");
  writeFileSync(join(home, "docs", "run.command"), "echo hi\n");
  mkdirSync(join(home, "Applications", "Thing.app"), { recursive: true });
  const corillo = join(home, "Applications", "Corillo.app");
  mkdirSync(corillo);
  const { app, page, store } = await launchApp(t, {
    env: { ...stand.env(), TASKS_CORILLO: corillo, TASKS_LINKS_HOME: home },
    prepare: (s) => prepare(s, home),
  });
  await firstDrawn(page);
  return { app, page, store, stand, home, corillo };
}

const NOTES = [
  "Read the spec before Friday and comment in Corillo.",
  "~/docs/new-lease-spec.md",
  "- https://example.com/lease/overview",
  "Background: https://example.org/history has more, and so does ~/docs/report.pdf.",
  "Not these: ~/docs/run.command ~/Applications/Thing.app javascript:alert(1)",
].join("\n");

/** What the notes show, read: their text, and each link's text, tooltip and how it is drawn. */
const shown = (page: Page) =>
  page.evaluate(() => {
    const read = document.querySelector<HTMLElement>("#detail-fields .edit-notes-read");
    return {
      read: read === null ? null : read.textContent,
      box: document.querySelector("#detail-fields textarea.edit-notes") !== null,
      links: [...document.querySelectorAll<HTMLElement>("#detail-fields .note-link")].map((l) => ({
        text: l.textContent,
        tip: l.title,
        role: l.getAttribute("role"),
        bidi: getComputedStyle(l).unicodeBidi,
        direction: getComputedStyle(l).direction,
      })),
      anchors: document.querySelectorAll("a, [href]:not(link)").length,
    };
  });

/** The buttons under the title: what each says, where it goes as shown beside it, and whether they sit between the title and the settings. */
const buttons = (page: Page) =>
  page.evaluate(() => {
    const items = [...document.querySelectorAll<HTMLElement>("#detail .open-link")];
    const title = document.querySelector("#detail .edit-title")!.getBoundingClientRect();
    const settings = document.querySelector("#detail .edit-grid")!.getBoundingClientRect();
    return {
      items: items.map((i) => [i.querySelector("button")!.textContent, i.querySelector(".open-where")!.textContent]),
      placed: items.every((i) => i.getBoundingClientRect().top >= title.bottom && i.getBoundingClientRect().bottom <= settings.top),
    };
  });

test("the notes show their links, each one's text exactly where it goes, and a click on one opens it and nothing else", async (t) => {
  let id = 0;
  const { page, stand, home, corillo } = await start(t, (s) => void (id = s.addTask(CLI, { title: "Review the new lease spec", due: TODAY, notes: NOTES }).id));
  await openTask(page, id);
  const s = (await eventually(async () => {
    const now = await shown(page);
    return now.read !== null ? now : null;
  }, 5_000, "the notes with their links"))!;
  assert.equal(s.read, NOTES, "the notes show whole, exactly as kept");
  assert.equal(s.box, false, "the box is put away while they are read");
  assert.equal(s.anchors, 0, "no link in the page can take it anywhere");
  assert.deepEqual(
    s.links.map((l) => [l.text, l.tip]),
    [
      ["~/docs/new-lease-spec.md", "Opens ~/docs/new-lease-spec.md in Corillo."],
      ["https://example.com/lease/overview", "Opens https://example.com/lease/overview in your browser."],
      ["https://example.org/history", "Opens https://example.org/history in your browser."],
      ["~/docs/report.pdf", "Opens ~/docs/report.pdf."],
    ],
    "a command file, an app and a javascript: address are no links",
  );
  for (const l of s.links) assert.deepEqual([l.role, l.bidi, l.direction], ["link", "isolate-override", "ltr"], "drawn in its own order, apart from the text around it");
  assert.deepEqual(stand.openCalls(), [], "nothing opens by itself");

  await page.locator("#detail-fields .note-link", { hasText: "new-lease-spec.md" }).click();
  await eventually(() => stand.openCalls().length === 1, 5_000, "the first open");
  await page.locator("#detail-fields .note-link", { hasText: "example.org" }).click();
  await eventually(() => stand.openCalls().length === 2, 5_000, "the second open");
  assert.deepEqual(stand.openCalls().map((c) => c.args), [
    ["-a", corillo, join(home, "docs", "new-lease-spec.md")],
    ["-u", "https://example.org/history"],
  ]);
  assert.equal((await shown(page)).box, false, "a click on a link doesn't start editing");

  // A double click opens it once.
  await page.locator("#detail-fields .note-link", { hasText: "example.com/lease" }).dblclick();
  await eventually(() => stand.openCalls().length === 3, 5_000, "the third open");
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(stand.openCalls().length, 3, "once, not twice");
});

test("a click elsewhere on the notes goes to the box, caret where the person clicked; what they type is kept as typed, and the links show again", async (t) => {
  let id = 0;
  const { page, store } = await start(t, (s) => void (id = s.addTask(CLI, { title: "Review", due: TODAY, notes: NOTES }).id));
  await openTask(page, id);
  await page.waitForSelector("#detail-fields .edit-notes-read");

  // On the word "Friday".
  const word = await page.evaluate(() => {
    const piece = document.querySelector<HTMLElement>("#detail-fields .note-text")!;
    const node = piece.firstChild as Text;
    const at = node.data.indexOf("Friday");
    const range = document.createRange();
    range.setStart(node, at + 2);
    range.setEnd(node, at + 3);
    const r = range.getBoundingClientRect();
    return { x: r.left + 1, y: r.top + r.height / 2, at: at + 2 };
  });
  await page.mouse.click(word.x, word.y);
  const box = page.locator("#detail-fields textarea.edit-notes");
  await box.waitFor({ state: "visible" });
  const caret = await box.evaluate((el: HTMLTextAreaElement) => ({ value: el.value, at: el.selectionStart, focused: document.activeElement === el }));
  assert.equal(caret.value, NOTES, "the box holds the notes exactly");
  assert.equal(caret.focused, true);
  assert.ok(Math.abs(caret.at - word.at) <= 1, `the caret is at ${caret.at}, where the person clicked (${word.at})`);

  // The person types, with odd spacing and a link of their own, and leaves the box.
  const typed = "  See also https://example.net/a_(b)  ,  ~/docs/report.pdf\t";
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.type(`\n${typed}`);
  await box.blur();
  const want = `${NOTES}\n${typed}`;
  await eventually(() => store.getTask(CLI, id).notes === want, 5_000, "the notes as the person typed them");
  const after = (await eventually(async () => {
    const s = await shown(page);
    return s.read === want ? s : null;
  }, 5_000, "the links again"))!;
  assert.ok(after.links.some((l) => l.text === "https://example.net/a_(b)"), "the person's new link is a link");
});

test("by the keys: Return on the notes goes to the box, Escape comes back keeping what was typed, and Return on a link opens it", async (t) => {
  let id = 0;
  const { app, page, stand, store } = await start(t, (s) => void (id = s.addTask(CLI, { title: "Review", due: TODAY, notes: NOTES }).id));
  await openTask(page, id);
  await page.focus("#detail-fields .edit-notes-read");
  await page.keyboard.press("Enter");
  const box = page.locator("#detail-fields textarea.edit-notes");
  await box.waitFor({ state: "visible" });
  assert.equal(await box.evaluate((el) => document.activeElement === el), true);
  await page.keyboard.type("half a thought");
  await page.keyboard.press("Escape");
  // Batch 10, F-1: Escape keeps what was typed, and Command-Z takes it back.
  await storeHas(store, id, (x) => x.notes === `${NOTES}half a thought`, "Escape kept what was typed");
  await chooseMenu(app, "undo");
  await storeHas(store, id, (x) => x.notes === NOTES, "Command-Z took it back");
  await page.waitForSelector("#detail-fields .edit-notes-read");
  await eventually(async () => (await shown(page)).read === NOTES, 5_000, "the notes, read, as they were");

  await page.focus("#detail-fields .edit-notes-read");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "~/docs/new-lease-spec.md", "Tab goes to the first link");
  await page.keyboard.press("Enter");
  await eventually(() => stand.openCalls().length === 1, 5_000, "the open");
  assert.equal((await shown(page)).box, false, "Return on a link opens it, it doesn't edit");
});

test("a link alone on its line gets a button under the title, with where it goes beside it, whole; at most three", async (t) => {
  let id = 0;
  let few = 0;
  const { page, stand, home, corillo } = await start(t, (s) => {
    id = s.addTask(CLI, { title: "Review the new lease spec", due: TODAY, notes: NOTES }).id;
    few = s.addTask(CLI, {
      title: "Many",
      due: TODAY,
      notes: ["~/docs/My Notes/plan for 2027.md", "~/docs/report.pdf", "https://example.com/a", "https://example.com/b", "~/docs/report.pdf"].join("\n"),
    }).id;
  });
  await openTask(page, id);
  const b = (await eventually(async () => {
    const now = await buttons(page);
    return now.items.length > 0 ? now : null;
  }, 5_000, "the buttons"))!;
  assert.deepEqual(b.items, [
    ["Open new-lease-spec.md in Corillo", "~/docs/new-lease-spec.md"],
    ["Open example.com", "https://example.com/lease/overview"],
  ], "the links inside a sentence get none");
  assert.equal(b.placed, true, "between the title and the settings (Batch 10, F-9)");
  await page.locator("#detail .open-button", { hasText: "Open example.com" }).click();
  await eventually(() => stand.openCalls().length === 1, 5_000, "the open");
  assert.deepEqual(stand.openCalls()[0]!.args, ["-u", "https://example.com/lease/overview"]);

  await openTask(page, few);
  const many = await eventually(async () => {
    const now = await buttons(page);
    return now.items[0]?.[0] === "Open plan for 2027.md in Corillo" ? now : null;
  }, 5_000, "the other task's buttons");
  assert.deepEqual(many!.items, [
    ["Open plan for 2027.md in Corillo", "~/docs/My Notes/plan for 2027.md"],
    ["Open report.pdf", "~/docs/report.pdf"],
    ["Open example.com", "https://example.com/a"],
  ]);
  await page.locator("#detail .open-button", { hasText: "plan for 2027" }).click();
  await eventually(() => stand.openCalls().length === 2, 5_000, "the second open");
  assert.deepEqual(stand.openCalls()[1]!.args, ["-a", corillo, join(home, "docs", "My Notes", "plan for 2027.md")]);
});

test("a task waiting for the person's OK shows no links and no buttons, and its notes are the box, until the person approves it", async (t) => {
  let id = 0;
  const { page, stand } = await start(t, (s) => void (id = s.addTask(unwatchedRun(s).run, { title: "Read this", notes: NOTES }).id));
  await page.click(".tab[data-tab='review']");
  await openTask(page, id);
  await page.waitForSelector("#detail .waiting-approve");
  const s = await shown(page);
  assert.deepEqual([s.read, s.box, s.links.length], [null, true, 0], "the box, with no links");
  assert.equal(await page.inputValue("#detail-fields textarea.edit-notes"), NOTES);
  assert.deepEqual((await buttons(page)).items, [], "no buttons");

  await page.click("#detail .waiting-approve");
  await eventually(async () => (await buttons(page)).items.length === 2, 5_000, "the buttons once approved");
  assert.equal((await shown(page)).links.length, 4, "and the links");
  assert.deepEqual(stand.openCalls(), [], "approving opened nothing");
});

test("a file that changed since the notes were drawn is refused at the click, in plain words, and nothing opens", async (t) => {
  let id = 0;
  const { page, stand, home } = await start(t, (s) => void (id = s.addTask(CLI, { title: "Review", due: TODAY, notes: NOTES }).id));
  await openTask(page, id);
  await page.waitForSelector("#detail .open-button");
  rmSync(join(home, "docs", "new-lease-spec.md"));
  await page.locator("#detail .open-button", { hasText: "new-lease-spec.md" }).click();
  await noticeSays(page, "Can't find new-lease-spec.md. It may have moved.");
  assert.deepEqual(stand.openCalls(), []);
});

test("in a narrow pane the buttons and a long address fit: nothing sticks out, and where each goes shows whole", async (t) => {
  let id = 0;
  const long = `https://example.com/${"a-very-long-part-of-an-address/".repeat(6)}end`;
  const { app, page } = await start(t, (s) => void (id = s.addTask(CLI, { title: "Read", due: TODAY, notes: `~/docs/My Notes/plan for 2027.md\n${long}` }).id));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(560, 800));
  await openTask(page, id);
  await page.waitForFunction(() => document.getElementById("detail")!.getBoundingClientRect().width <= 320);
  await page.waitForSelector("#detail .open-button");
  const fit = await page.evaluate(() => {
    const pane = document.getElementById("detail")!;
    const edge = pane.getBoundingClientRect().right;
    const parts = [...document.querySelectorAll<HTMLElement>("#detail .open-link, #detail .open-button, #detail .open-where, #detail .note-link")];
    return {
      overflows: pane.scrollWidth > pane.clientWidth,
      past: parts.filter((el) => el.getBoundingClientRect().right > edge + 0.5).map((el) => el.className),
      where: [...document.querySelectorAll<HTMLElement>("#detail .open-where")].map((el) => ({ text: el.textContent, whole: el.scrollWidth <= el.clientWidth + 1 })),
    };
  });
  assert.equal(fit.overflows, false, "nothing sticks out of the pane");
  assert.deepEqual(fit.past, []);
  assert.deepEqual(fit.where, [
    { text: "~/docs/My Notes/plan for 2027.md", whole: true },
    { text: long, whole: true },
  ]);
});

test("a task whose notes, kept from before Batch 5, hold a line or paragraph separator or a lone carriage return opens, with its links", async (t) => {
  // The store has turned these into line breaks since Batch 5, so they are written into the file here, as old notes have them.
  const old = `Read https://example.com/guide${String.fromCodePoint(0x2028)}then ~/docs/new-lease-spec.md${String.fromCodePoint(0x2029)}and the rest.`;
  const cr = "Read https://example.com/guide\rthen the rest.";
  const ids = { old: 0, cr: 0 };
  const { page } = await start(t, (s) => {
    ids.old = s.addTask(CLI, { title: "Read the old notes", due: TODAY, notes: "Kept before Batch 5." }).id;
    ids.cr = s.addTask(CLI, { title: "Read the other old notes", due: TODAY, notes: "Kept before Batch 5." }).id;
    const raw = new DatabaseSync(s.file);
    try {
      raw.prepare("UPDATE tasks SET notes = ? WHERE id = ?").run(old, ids.old);
      raw.prepare("UPDATE tasks SET notes = ? WHERE id = ?").run(cr, ids.cr);
    } finally {
      raw.close();
    }
  });
  await openTask(page, ids.old);
  const s = (await eventually(async () => {
    const now = await shown(page);
    return now.read !== null ? now : null;
  }, 5_000, "the notes with their links"))!;
  assert.equal(s.read, old, "the notes show whole, exactly as kept");
  assert.deepEqual(s.links.map((l) => l.text), ["https://example.com/guide", "~/docs/new-lease-spec.md"]);

  // A box can't hold a lone carriage return (it reads it as a line break), so these notes are the box, as notes with no links are.
  await openTask(page, ids.cr);
  assert.equal(await page.inputValue("#detail-fields textarea.edit-notes"), cr.replace("\r", "\n"));
});

test("a letter typed on the notes, read, or on one of their links goes into the box and types itself there: T, W and D never act on the task", async (t) => {
  let id = 0;
  const { app, page, store, stand } = await start(t, (s) => void (id = s.addTask(CLI, { title: "Review", due: TODAY, notes: NOTES }).id));
  await openTask(page, id);
  await page.waitForSelector("#detail-fields .edit-notes-read");
  const box = page.locator("#detail-fields textarea.edit-notes");
  const unchanged = () => {
    const now = store.getTask(CLI, id);
    assert.deepEqual([now.status, now.deferUntil, now.due], ["open", null, TODAY], "the task is as it was");
  };

  // From the settings, Tab goes to the notes, read.
  await page.locator("#detail-fields .edit-grid select").last().focus();
  for (let i = 0; i < 12; i++) {
    if (await page.evaluate(() => document.activeElement?.classList.contains("edit-notes-read"))) break;
    await page.keyboard.press("Tab");
  }
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("edit-notes-read")), true, "Tab to the notes");
  await page.keyboard.type("td");
  await new Promise((resolve) => setTimeout(resolve, 300));
  unchanged();
  assert.equal(await box.evaluate((el: HTMLTextAreaElement) => ({ value: el.value, keys: document.activeElement === el, caret: el.selectionStart })).then(JSON.stringify), JSON.stringify({ value: `${NOTES}td`, keys: true, caret: NOTES.length + 2 }), "the box holds what the person typed, at the end");
  assert.doesNotMatch(await notice(page), /Deferred/);
  await page.keyboard.press("Escape");
  // Batch 10, F-1: Escape keeps what was typed, and Command-Z takes it back.
  await storeHas(store, id, (x) => x.notes === `${NOTES}td`, "Escape kept what was typed");
  await chooseMenu(app, "undo");
  await storeHas(store, id, (x) => x.notes === NOTES, "Command-Z took it back");
  await page.waitForSelector("#detail-fields .edit-notes-read");

  // The keys on a link (as after opening one): the same.
  await page.locator("#detail-fields .note-link").first().focus();
  await page.keyboard.type("W");
  await new Promise((resolve) => setTimeout(resolve, 300));
  unchanged();
  assert.equal(await box.inputValue(), `${NOTES}W`);
  await page.keyboard.press("Escape");
  await page.waitForSelector("#detail-fields .edit-notes-read");

  // Escape on the notes, read, leaves them as it leaves a box: the task stays open.
  await page.focus("#detail-fields .edit-notes-read");
  await page.keyboard.press("Escape");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("edit-notes-read")), false, "Escape left the notes");
  assert.equal(await page.locator(`#detail-fields .edit[data-task-id="${id}"]`).count(), 1, "the task is still open");
  assert.deepEqual(stand.openCalls(), [], "nothing opened");
});

test("on a link or the notes, only Return on its own opens or edits: Command-Return marks the task done, as anywhere", async (t) => {
  let id = 0;
  const { app, page, store, stand } = await start(t, (s) => void (id = s.addTask(CLI, { title: "Review", due: TODAY, notes: NOTES }).id));
  await openTask(page, id);
  await page.waitForSelector("#detail-fields .edit-notes-read");
  await page.locator("#detail-fields .note-link").first().focus();
  await page.keyboard.press("Meta+Enter");
  await storeHas(store, id, (x) => x.status === "done", "Command-Return on a link: done");
  for (const key of ["Shift+Enter", "Alt+Enter"]) {
    await page.locator("#detail-fields .note-link").first().focus();
    await page.keyboard.press(key);
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(stand.openCalls(), [], "nothing opened");
  await command(app, "undo");
  await storeHas(store, id, (x) => x.status === "open", "undone");

  await page.waitForSelector("#detail-fields .edit-notes-read");
  await page.focus("#detail-fields .edit-notes-read");
  await page.keyboard.press("Meta+Enter");
  await storeHas(store, id, (x) => x.status === "done", "Command-Return on the notes: done");
  assert.equal(await page.locator("#detail-fields textarea.edit-notes").count(), 0, "and not the box");
});

/** What is under a spot in the window: a link or a button that opens one (where it goes), Approve, or null. */
const linkAt = (page: Page, spot: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    const link = el?.closest<HTMLElement>(".note-link, .open-button");
    if (link) return `link:${link.dataset.target ?? link.dataset.focusKey}`;
    return el?.closest(".waiting-approve") ? "approve" : null;
  }, spot);

test("a double click on Approve opens nothing that comes under the pointer once it approves: not a link at the end of the notes, nor a button", async (t) => {
  // The run wrote the notes, links included: they show once the person approves, and the buttons under the title push the notes down under Approve.
  const notes = [
    "Read the spec and the pages below before the call.",
    "~/docs/new-lease-spec.md",
    "https://example.com/lease/overview",
    "~/docs/report.pdf",
    ...Array.from({ length: 8 }, (_, n) => `https://example.com/lease/a-long-page-the-run-wrote-about-part-${n + 1}-and-what-it-found`),
  ].join("\n");
  let id = 0;
  const { app, page, store, stand } = await start(t, (s) => void (id = s.addTask(unwatchedRun(s).run, { title: "Read this", notes }).id));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(900, 1000));
  await page.click(".tab[data-tab='review']");
  await openTask(page, id);
  const spot = await middleOf(page, "#detail .waiting-approve");
  await page.mouse.move(spot.x, spot.y);
  // The first click approves. The second of the double click comes once the pane is drawn again.
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await eventually(() => !store.getTask(CLI, id).waitingForOk, 5_000, "approved");
  await page.waitForSelector("#detail .open-button");
  assert.match((await linkAt(page, spot)) ?? "", /^link:/, "a link is under the pointer now");
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepEqual(stand.openCalls(), [], "nothing opened");
});

test("a button or link that comes under the resting pointer ignores a click there for a moment, as Approve does; a click after it opens", async (t) => {
  let id = 0;
  const { page, store, stand } = await start(t, (s) => void (id = s.addTask(CLI, { title: "Review the new lease spec", due: TODAY, notes: "Read it before Friday." }).id));
  await openTask(page, id);
  // The person is about to click Defer until, the first of the settings under the title.
  const settings = await page.locator("#detail .edit-grid").boundingBox();
  const spot = { x: settings!.x + 24, y: settings!.y + 14 };
  await page.mouse.move(spot.x, spot.y);
  // A session working on it puts the page it is about on a line of its own: a button comes under the title, under the pointer.
  store.updateTask(CLI, id, { notes: "Read it before Friday.\nhttps://example.com/lease/overview" });
  await page.waitForSelector("#detail .open-button");
  const arrived = await page.evaluate(() => performance.now());
  assert.equal(await linkAt(page, spot), "link:https://example.com/lease/overview", "the button is under the pointer");
  await page.mouse.click(spot.x, spot.y);
  const late = (await page.evaluate(() => performance.now())) - arrived;
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(stand.openCalls(), [], `the click, ${Math.round(late)} ms after the button came, opened the page`);

  // After the pause, the person has seen it: the same click opens it.
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  await page.mouse.click(spot.x, spot.y);
  await eventually(() => stand.openCalls().length === 1, 5_000, "the open");
  assert.deepEqual(stand.openCalls()[0]!.args, ["-u", "https://example.com/lease/overview"]);
});
