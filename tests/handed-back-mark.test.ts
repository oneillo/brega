// Batch 12, item 7: a task an agent handed back shows it on its row, quietly,
// so the person sees which task needs them without opening it: a dot, then "Handed
// back" in the row's quiet words, as a working agent's name sits after its
// dot, with who handed it back on its tooltip and its name for VoiceOver. It goes when the person
// changes the task, starts it again or finishes it. The window knows from
// the trail (the store's handedBack), which stays as it is: reading it
// writes nothing. The window runs hidden on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { buildView } from "../src/main/views.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { HANDED_BACK, handedBackWords, rowName, type RowFacts } from "../src/renderer/lists/words.ts";
import { addDays, type Actor, type By, type SessionRecord, type Store, type TaskId } from "../src/store/index.ts";
import { asSession, cli, ownSession, scratchStore, window as YOU } from "./helpers/store-setup.ts";
import { axTree, nodeFor } from "./helpers/access-tree.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { chooseMenu, openTask, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

/** Writer, started on the task from the window, hands it back with its reason, and its session ends. */
function writerHandsBack(store: Store, id: TaskId, why = "The three openings are in the draft; which one is yours to pick."): SessionRecord {
  const { session } = store.startSession(YOU, id, "writer");
  store.handBack(asSession(session), id, why);
  store.endSession(YOU, session.id);
  return session;
}

/** Who handed each task back, as the store says now. */
const marked = (store: Store, actor: Actor = YOU) => Object.fromEntries([...store.handedBack(actor)].map(([id, by]) => [id, by.agent ?? by.kind]));

test("the store knows which open tasks an agent handed back, until the person changes one, it is started or handed off again, or it is finished", (t) => {
  const { store } = scratchStore(t);
  const add = (title: string) => store.addTask(YOU, { title }).id;
  const [opening, receipts, flights, hedge, plain] = ["Choose the opening line", "Sort the receipts", "Book the flights", "Trim the hedge", "Water the plants"].map(add) as [number, number, number, number, number];
  assert.deepEqual(marked(store), {});

  writerHandsBack(store, opening);
  store.handBack(ownSession, receipts, "I can't reach the shared drive.");
  writerHandsBack(store, flights);
  writerHandsBack(store, hedge);
  assert.deepEqual(marked(store), { [opening]: "writer", [receipts]: "own session", [flights]: "writer", [hedge]: "writer" }, "its session ending since doesn't take it off");

  // What agents write on it since doesn't take it off either: it still waits for the person.
  store.addTrailLine(ownSession, opening, "One more thought: the second opening is shortest.");
  store.updateTask(ownSession, receipts, { notes: "The drive is down until Monday." });
  const trail = store.trail(YOU, opening);
  assert.deepEqual(marked(store), { [opening]: "writer", [receipts]: "own session", [flights]: "writer", [hedge]: "writer" });
  assert.deepEqual(store.trail(YOU, opening), trail, "reading it writes nothing on the trail");

  // The person changes one, in the window or at the command line: it is theirs to deal with now, and the mark goes.
  store.updateTask(YOU, opening, { title: "Choose the newsletter's opening line" });
  store.updateTask(cli, receipts, { due: TODAY });
  // Started again, it goes; finished, it goes, and brought back it doesn't return.
  store.startSession(YOU, flights, "writer");
  store.finishTask(YOU, hedge);
  store.restoreTask(YOU, hedge);
  assert.deepEqual(marked(store), {});

  // Handed off again and handed back again: marked again, by whoever handed it back last.
  store.handOff(cli, plain, "trainer");
  assert.deepEqual(marked(store), {});
  const { session } = store.startSession(cli, plain, "trainer", { handoff: true });
  store.handBack(asSession(session), plain, "No gym this week.");
  assert.deepEqual(marked(store), { [plain]: "trainer" });
  // A session sees only its own task's.
  assert.deepEqual(marked(store, asSession(session)), { [plain]: "trainer" });
  const other = store.startSession(YOU, add("Another"), "writer").session;
  assert.deepEqual(marked(store, asSession(other)), {});
});

test("a row carries who handed it back, on Tasks and in a search, and nowhere else", (t) => {
  const { store, clock } = scratchStore(t);
  const id = store.addTask(YOU, { title: "Choose the opening line" }).id;
  store.addTask(YOU, { title: "Water the plants" });
  writerHandsBack(store, id);
  const rows = (request: Parameters<typeof buildView>[2]) => buildView(store, YOU, request, clock()).groups.flatMap((g) => g.rows);
  for (const request of [{ tab: "tasks", whose: "mine", showDeferred: false }, { search: "opening" }] as const) {
    const row = rows(request).find((r) => r.id === id);
    assert.equal(row?.handedBack?.agent, "writer", JSON.stringify(request));
    assert.ok(rows(request).filter((r) => r.id !== id).every((r) => r.handedBack === null));
  }
  store.finishTask(YOU, id);
  assert.equal(rows({ tab: "done" }).find((r) => r.id === id)?.handedBack, null);
});

test("its words: the mark's name, and the row read whole", () => {
  const writer: By = { kind: "started session", via: "connector", sessionId: 1, agent: "writer", attended: true };
  const own: By = { kind: "own session", via: "connector", sessionId: null, agent: null, attended: null };
  assert.equal(handedBackWords(writer), "Handed back by Writer");
  assert.equal(handedBackWords(own), "Handed back by your session");
  const facts: RowFacts = { title: "Choose the opening line", status: "open", agent: null, handedBack: writer, working: false, madeBy: null, finishedBy: null, finishedAt: null, back: null, repeats: null, due: "2026-11-11" };
  assert.equal(rowName(facts, "2026-11-13"), "Choose the opening line, handed back by Writer, due Nov 11");
  assert.equal(rowName({ ...facts, handedBack: null }, "2026-11-13"), "Choose the opening line, due Nov 11");
});

/** What each row with a mark shows: its tooltip, and its name in the accessibility tree (what VoiceOver is given). */
const marks = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>("#view .row")]
        .filter((row) => row.querySelector(".row-handed-back"))
        .map((row) => [row.querySelector(".row-title")!.textContent, row.querySelector<HTMLElement>(".row-handed-back")!.title]),
    ),
  );

/** The mark's dot and its words against what they sit on, in the page: their contrast, as WCAG 2.2 counts it. */
const contrast = (page: Page, id: number) =>
  page.evaluate((id) => {
    const rgb = (css: string) => (/\(([^)]*)\)/.exec(css)![1]!.split(/[\s,/]+/).filter(Boolean).map(Number) as number[]);
    const lum = ([r, g, b]: number[]) => {
      const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
    };
    const ratio = (x: number, y: number) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    const mark = document.querySelector<HTMLElement>(`.row[data-task-id="${id}"] .row-handed-back`)!;
    let under: Element | null = mark.parentElement;
    while (under && rgb(getComputedStyle(under).backgroundColor)[3] === 0) under = under.parentElement;
    const surface = lum(rgb(getComputedStyle(under ?? document.body).backgroundColor));
    return {
      dot: ratio(lum(rgb(getComputedStyle(mark.querySelector(".row-handed-back-dot")!).backgroundColor)), surface),
      words: ratio(lum(rgb(getComputedStyle(mark).color)), surface),
    };
  }, id);

/** Enough contrast: the dot 3:1, a mark; its words 4.5:1, small words. */
const reads = (c: { dot: number; words: number }) => c.dot >= 3 && c.words >= 4.5;

async function scheme(app: ElectronApplication, dark: boolean) {
  await app.evaluate(({ nativeTheme }, d) => void (nativeTheme.themeSource = d ? "dark" : "light"), dark);
}

test("Help's line about a task handed back names the row's mark in its own words (review B12-R7)", () => {
  const text = HELP_BODY.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  assert.ok(text.includes(`When an agent hands a task back, or stops before it is done, the top of the task's details says so and why. ${HANDED_BACK} also shows on its row.`), "Help names Handed back");
});

test("the window: a dot and 'Handed back' on the row, named for VoiceOver, read in light and dark, gone once the person changes the task", async (t) => {
  const ids = { opening: 0, receipts: 0, plants: 0 };
  const { app, page, store } = await launchApp(t, {
    prepare: (store) => {
      ids.opening = store.addTask(YOU, { title: "Choose the opening line", due: TODAY }).id;
      ids.receipts = store.addTask(YOU, { title: "Sort the receipts", due: TODAY }).id;
      ids.plants = store.addTask(YOU, { title: "Water the plants", due: TODAY }).id;
      writerHandsBack(store, ids.opening);
      store.handBack(ownSession, ids.receipts, "I can't reach the shared drive.");
    },
  });
  await firstDrawn(page);
  await eventually(async () => Object.keys(await marks(page)).length === 2, 5_000, "two rows marked");
  assert.deepEqual(await marks(page), { "Choose the opening line": "Handed back by Writer", "Sort the receipts": "Handed back by your session" });

  // VoiceOver: the mark is one image with its name, read once: its words aren't read again on their own. The row is read with it.
  const tree = await axTree(page);
  const mark = await nodeFor(page, tree, `.row[data-task-id="${ids.opening}"] .row-handed-back`);
  assert.deepEqual([mark?.role, mark?.name], ["image", "Handed back by Writer"]);
  assert.deepEqual(tree.filter((n) => n.name === HANDED_BACK), [], "the words on the row are the image's own");
  assert.equal(await page.locator(`.row[data-task-id="${ids.opening}"]`).getAttribute("aria-label"), "Choose the opening line, handed back by Writer");
  // Quiet: the dot the size of the one in a working agent's name, then "Handed back" in the row's quiet words, after the title.
  const look = await page.evaluate((id) => {
    const el = document.querySelector<HTMLElement>(`.row[data-task-id="${id}"] .row-handed-back`)!;
    const dot = el.querySelector<HTMLElement>(".row-handed-back-dot")!;
    const s = getComputedStyle(el);
    const quiet = getComputedStyle(el.parentElement!);
    return {
      inMeta: el.parentElement!.classList.contains("row-meta"),
      text: el.textContent,
      dotFirst: el.firstElementChild === dot,
      dot: [dot.getBoundingClientRect().width, dot.getBoundingClientRect().height, getComputedStyle(dot).borderRadius],
      type: [s.fontSize, s.fontWeight, s.color === quiet.color],
    };
  }, ids.opening);
  assert.deepEqual(look, { inMeta: true, text: HANDED_BACK, dotFirst: true, dot: [6, 6, "50%"], type: ["12px", "400", true] });

  // It reads against the row, the row under the pointer and the open row's tint, light and dark.
  for (const dark of [false, true]) {
    await scheme(app, dark);
    await page.waitForTimeout(200);
    assert.ok(reads(await contrast(page, ids.receipts)), `on the row, ${dark ? "dark" : "light"}: ${JSON.stringify(await contrast(page, ids.receipts))}`);
    await page.hover(`.row[data-task-id="${ids.receipts}"] .row-title`);
    assert.ok(reads(await contrast(page, ids.receipts)), `under the pointer, ${dark ? "dark" : "light"}: ${JSON.stringify(await contrast(page, ids.receipts))}`);
  }
  await scheme(app, false);

  // Opened, it keeps its mark: opening changes nothing.
  await openTask(page, ids.opening);
  for (const dark of [false, true]) {
    await scheme(app, dark);
    await page.waitForTimeout(200);
    assert.ok(reads(await contrast(page, ids.opening)), `on the open row, ${dark ? "dark" : "light"}: ${JSON.stringify(await contrast(page, ids.opening))}`);
  }
  await scheme(app, false);
  assert.deepEqual(Object.keys(await marks(page)).sort(), ["Choose the opening line", "Sort the receipts"]);

  // An agent's note since leaves it; the person's change to the title takes it off.
  store.addTrailLine(ownSession, ids.opening, "The second opening is the shortest.");
  await page.waitForTimeout(1_500);
  assert.ok("Choose the opening line" in (await marks(page)), "an agent's note leaves the mark");
  const title = page.locator("#detail .edit-title");
  await title.fill("Choose the newsletter's opening line");
  await title.press("Enter");
  await eventually(async () => Object.keys(await marks(page)).join() === "Sort the receipts", 5_000, "the mark gone from the task the person changed");
  assert.equal(await page.locator(`.row[data-task-id="${ids.opening}"]`).getAttribute("aria-label"), "Choose the newsletter's opening line");

  // Ticked done, it leaves the list; brought back with Command-Z, it has no mark.
  await page.click(`.row[data-task-id="${ids.receipts}"] .row-done`);
  await eventually(() => store.getTask(YOU, ids.receipts).status === "done", 5_000, "the receipts done");
  await chooseMenu(app, "undo");
  await eventually(() => store.getTask(YOU, ids.receipts).status === "open", 5_000, "the receipts back");
  await page.locator(`.row[data-task-id="${ids.receipts}"]`).waitFor({ state: "attached" });
  await page.waitForTimeout(500);
  assert.deepEqual(await marks(page), {});
});

/** Where the mark, the title and the due day sit on a row, and whether the mark's words are cut. */
const placed = (page: Page, id: number) =>
  page.evaluate((id) => {
    const row = document.querySelector<HTMLElement>(`.row[data-task-id="${id}"]`)!;
    const box = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const mark = row.querySelector<HTMLElement>(".row-handed-back")!;
    return {
      list: document.getElementById("view")!.getBoundingClientRect().width,
      row: box(row)!,
      title: box(row.querySelector(".row-title"))!,
      mark: box(mark)!,
      due: box(row.querySelector(".row-due")),
      cut: mark.scrollWidth > mark.clientWidth + 1,
    };
  }, id);

type Box = { left: number; right: number; top: number; bottom: number };
const overlap = (a: Box, b: Box) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
const inside = (a: Box, b: Box) => a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5;

test("the mark's words are never cut or crowded: next to a due day, at the narrowest window, and in the narrowest list beside a task", async (t) => {
  const ids = { late: 0, long: 0, other: 0 };
  const { app, page } = await launchApp(t, {
    prepare: (store) => {
      ids.late = store.addTask(YOU, { title: "Renew the car registration", due: addDays(TODAY, -2) }).id;
      ids.long = store.addTask(YOU, { title: "Write the long reply to the landlord about the broken boiler, the deposit and the dates", due: addDays(TODAY, -1) }).id;
      ids.other = store.addTask(YOU, { title: "Water the plants", due: TODAY }).id;
      store.handBack(ownSession, ids.late, "I can't reach the site.");
      writerHandsBack(store, ids.long);
    },
  });
  await firstDrawn(page);
  const size = async (width: number) => {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 700), width);
    await page.waitForFunction((w) => document.body.clientWidth === w, width);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  };
  const check = async (where: string) => {
    for (const id of [ids.late, ids.long]) {
      const at = await placed(page, id);
      assert.equal(at.cut, false, `${where}: "Handed back" is whole`);
      assert.ok(inside(at.mark, at.row), `${where}: the mark is inside its row`);
      assert.ok(!overlap(at.mark, at.title), `${where}: the mark is clear of the title`);
      assert.ok(at.due, `${where}: the due day shows`);
      assert.ok(!overlap(at.mark, at.due), `${where}: the mark is clear of the due day`);
      assert.ok(at.mark.right <= at.due.left + 0.5 || at.due.top >= at.mark.bottom - 0.5, `${where}: the due day comes after it`);
    }
    return placed(page, ids.long);
  };
  // A usual window, then the narrowest the app allows.
  await size(900);
  await check("900 wide");
  await size(560);
  await check("560 wide");
  // The narrowest list: a task open beside it, the divider as far left as it goes.
  await size(900);
  await openTask(page, ids.other);
  const line = (await page.locator("#divider").boundingBox())!;
  await page.mouse.move(line.x + line.width / 2, line.y + 300);
  await page.mouse.down();
  await page.mouse.move(0, line.y + 300, { steps: 4 });
  await page.mouse.up();
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const thin = await check("the narrowest list");
  assert.ok(thin.list <= 300, `the list as narrow as it goes (${thin.list} pixels)`);
  // There the quiet words go under the title, starting where it starts (Batch 10, F-20).
  assert.ok(thin.mark.top >= thin.title.bottom - 0.5, "under the title");
  assert.ok(Math.abs(thin.mark.left - thin.title.left) <= 0.5, "starting where the title starts");
});
