// The rows (Batch 10, builder L): a row shows its day only where it adds
// something (F-19); a title keeps 160 pixels before its quiet words go under
// it, and an agent working now is a dot in its name (F-20); Show in Rex is a
// button (F-20); a cut title is its own tooltip (F-33); "Show fewer" after
// "N more" (F-32); Done says who did it, "by you" or "by Writer" (F-40), and
// a dropped task has a mark of its own to bring it back (F-25); Review shows
// two lines of what an agent did (F-10). One hidden app, on a throwaway
// folder with the test agents.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { addDays, type Actor, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { TODAY } from "./window-edit-helpers.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

const LONG = "Write the long reply to the landlord about the broken boiler, the deposit, the moving dates and the terms of the new lease";
const LONG_NOTE =
  "Found the warranty in the receipts folder, scanned both pages, saved them to Documents as warranty-dishwasher.pdf, and noted that it runs out next March, so a claim for the noisy pump should go in before then, with the receipt.";

interface Ids {
  long: number;
  running: number;
  upcoming: number;
  dropped: number;
  warranty: number;
  short: number;
}

function fill(store: Store): Ids {
  const add = (title: string, due: string | null, actor: Actor = YOU) => store.addTask(actor, { title, due }).id;
  add("Renew the car registration", addDays(TODAY, -2));
  // A day's newest task is at its top: the long title first.
  for (let i = 1; i <= 8; i++) add(`Something for today ${i}`, TODAY);
  const long = add(LONG, TODAY);
  const running = add("Draft the blog intro", TODAY);
  const { session } = store.startSession(YOU, running, "writer");
  store.setSessionPlace(YOU, session.id, "pane-1");
  add("Plan the trip", addDays(TODAY, 1));
  const upcoming = add("Book the dentist", addDays(TODAY, 3));
  store.finishTask(YOU, add("Pay the electricity bill", addDays(TODAY, -1)), "Paid online.");
  const post = add("Draft the post", null);
  const writing = store.startSession(YOU, post, "writer").session;
  store.finishTask({ kind: "started session", via: "connector", session: writing }, post, "Drafted it.");
  const warranty = add("Find the warranty", null, OWN);
  store.finishTask(OWN, warranty, LONG_NOTE);
  const short = add("Tidy the drafts folder", null, OWN);
  store.finishTask(OWN, short, "Tidied it.");
  const dropped = add("Return the library books", addDays(TODAY, -3));
  store.dropTask(YOU, dropped);
  return { long, running, upcoming, dropped, warranty, short };
}

async function size(app: ElectronApplication, page: Page, width: number, height = 640) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** Show a tab and wait for it. */
async function tab(page: Page, key: string) {
  await page.click(`.tab[data-tab='${key}']`);
  await page.waitForFunction((k) => document.getElementById("view")!.dataset.tab === k, key);
}

/** Open a task by its row, and wait until the pane holds it. */
async function openRow(page: Page, id: number) {
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  await page.waitForSelector(`.row[data-task-id='${id}'][aria-selected='true']`);
  await page.waitForFunction(() => !document.getElementById("detail")!.hidden);
}

/** Each drawn row's day words, by group: null where the row shows no due day. */
const daysOnRows = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>("#view section.group")].map((g) => [
        g.dataset.group!,
        [...g.querySelectorAll<HTMLElement>(".row")].map((row) => row.querySelector(".row-due")?.textContent ?? null),
      ]),
    ),
  );

/** Where each drawn row's title and quiet words sit. */
const rowBoxes = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#view .row")].map((row) => {
      const title = row.querySelector(".row-title")!.getBoundingClientRect();
      const meta = row.querySelector(".row-meta")!.getBoundingClientRect();
      return { id: row.dataset.taskId, title: { left: title.left, width: title.width, bottom: title.bottom }, meta: { left: meta.left, top: meta.top, width: meta.width } };
    }),
  );

/** Every row's title keeps 160 pixels beside its quiet words, or has its line to itself with them under it, starting where it starts. */
async function titlesKeepTheirRoom(page: Page, where: string) {
  const rows = await rowBoxes(page);
  assert.ok(rows.length >= 5, `${where}: rows were drawn`);
  for (const r of rows) {
    if (r.meta.width === 0) continue; // Nothing beside the title.
    const beside = r.meta.top < r.title.bottom - 1;
    if (beside) assert.ok(r.title.width >= 159.5, `${where}: T-${r.id}'s title is ${r.title.width} wide beside its quiet words`);
    else assert.ok(Math.abs(r.meta.left - r.title.left) <= 0.5, `${where}: T-${r.id}'s quiet words start at ${r.meta.left} under a title at ${r.title.left}`);
  }
}

test("a row shows its day only where it adds something, and its title is its tooltip when cut; 'Show fewer' takes a group back to seven", async (t) => {
  let ids: Ids | undefined;
  const { app, page } = await launchApp(t, { env: { TASKS_AGENTS_DIR: TEST_AGENTS }, prepare: (s) => void (ids = fill(s)) });
  await page.waitForSelector("#view section.group[data-group='today'] .row");
  await size(app, page, 900);

  // F-19: Today and Tomorrow say no day on their rows; Past due and Upcoming do.
  for (const key of ["tomorrow", "upcoming"]) await page.click(`.group[data-group='${key}'] .group-heading`);
  await page.waitForSelector(`.row[data-task-id='${ids!.upcoming}']`);
  const days = await daysOnRows(page);
  assert.deepEqual(days.today, Array(7).fill(null), "no 'Today' under Today");
  assert.deepEqual(days.tomorrow, [null], "no 'Tomorrow' under Tomorrow");
  assert.ok(days.past_due!.every((d) => d !== null && d !== ""), "Past due keeps its days");
  assert.ok(days.upcoming!.every((d) => d !== null && d !== ""), "Upcoming keeps its days");

  // F-33: a title cut short shows itself whole when pointed at; one that fits has no tooltip.
  const tip = async (id: number | string) => {
    const title = page.locator(typeof id === "number" ? `.row[data-task-id='${id}'] .row-title` : id);
    await title.hover();
    return title.getAttribute("title");
  };
  assert.equal(await tip(ids!.long), LONG);
  assert.equal(await tip("#view .group[data-group='today'] .row:nth-child(2) .row-title"), null, "a title that fits has none");

  // F-32: "N more" opens the rest; "Show fewer" takes it back to seven, its words where the titles start.
  await page.click(".group[data-group='today'] .group-more");
  await page.waitForSelector(".group[data-group='today'] .group-fewer");
  const today = () => page.$$eval(".group[data-group='today'] .row", (rows) => rows.length);
  assert.equal(await today(), 9);
  const fewer = page.locator(".group[data-group='today'] .group-fewer");
  assert.equal(await fewer.textContent(), "Show fewer");
  const starts = await page.evaluate(() => {
    const words = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().left;
    };
    return { fewer: words(document.querySelector(".group-fewer")!), title: words(document.querySelector(".group[data-group='today'] .row-title")!) };
  });
  assert.ok(Math.abs(starts.fewer - starts.title) <= 0.5, `"Show fewer" starts at ${starts.fewer}, the titles at ${starts.title}`);
  await fewer.click();
  await page.waitForSelector(".group[data-group='today'] .group-more");
  assert.equal(await today(), 7);
  assert.equal(await page.locator(".group[data-group='today'] .group-fewer").count(), 0);

  // A search keeps the days.
  await page.fill(".search-input", "Something");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "search");
  assert.deepEqual((await daysOnRows(page)).found, Array(8).fill("Today"), "a search keeps its days");
  await page.fill(".search-input", "");
  await page.waitForFunction(() => document.getElementById("view")!.dataset.tab === "tasks");
});

test("a title keeps 160 pixels before its quiet words go under it; an agent working now is a dot in its name; Show in Rex is a button", async (t) => {
  let ids: Ids | undefined;
  const { app, page } = await launchApp(t, { env: { TASKS_AGENTS_DIR: TEST_AGENTS }, prepare: (s) => void (ids = fill(s)) });
  await page.waitForSelector("#view section.group[data-group='today'] .row");
  await size(app, page, 900);
  await page.click(".whose-option[data-whose='all']");
  await page.waitForSelector(".row-rex");

  // F-20: no "Working now" words, a dot in Writer's name, with who and since when on its tooltip.
  const running = await page.evaluate((id) => {
    const row = document.querySelector<HTMLElement>(`.row[data-task-id='${id}']`)!;
    const who = row.querySelector<HTMLElement>(".row-who")!;
    const rex = row.querySelector<HTMLElement>(".row-rex")!;
    const s = getComputedStyle(rex);
    const probe = document.createElement("div");
    probe.style.background = "var(--button)";
    probe.style.borderColor = "var(--control-line)";
    document.body.append(probe);
    const tokens = { button: getComputedStyle(probe).backgroundColor, line: getComputedStyle(probe).borderTopColor };
    probe.remove();
    return {
      words: row.querySelector(".row-meta")!.textContent,
      tag: row.querySelector(".row-tag")?.textContent ?? null,
      who: who.textContent,
      dot: who.querySelector(".row-running") !== null,
      tip: who.title,
      rex: { tag: rex.tagName, height: rex.getBoundingClientRect().height, border: s.borderTopWidth, edge: s.borderTopColor, fill: s.backgroundColor },
      tokens,
    };
  }, ids!.running);
  assert.equal(running.tag, null, "no Working now tag");
  assert.doesNotMatch(running.words!, /Working now/);
  assert.deepEqual([running.who, running.dot], ["Writer", true]);
  assert.match(running.tip, /^Writer is working on it now/);
  assert.deepEqual(running.rex, { tag: "BUTTON", height: 28, border: "1px", edge: running.tokens.line, fill: running.tokens.button }, "Show in Rex looks like the button it is");

  await titlesKeepTheirRoom(page, "900, no task open");
  await openRow(page, ids!.long);
  await titlesKeepTheirRoom(page, "900, a task open");
  // The list at its narrowest, beside the pane.
  const divider = (await page.locator("#divider").boundingBox())!;
  await page.mouse.move(divider.x, divider.y + 200);
  await page.mouse.down();
  await page.mouse.move(0, divider.y + 200, { steps: 4 });
  await page.mouse.up();
  await titlesKeepTheirRoom(page, "the list at its narrowest");
  const under = (await rowBoxes(page)).find((r) => r.id === String(ids!.running))!;
  assert.ok(under.meta.top >= under.title.bottom - 1, "the running row's quiet words went under its title");
  // And the narrowest window, the list alone.
  await size(app, page, 560);
  await page.keyboard.press("Escape");
  await titlesKeepTheirRoom(page, "560, the list alone");
});

test("Done says who did each, 'by you' or 'by Writer'; a dropped task has a mark of its own that brings it back; Review shows two lines of what an agent did", async (t) => {
  let ids: Ids | undefined;
  const { app, page, store } = await launchApp(t, { env: { TASKS_AGENTS_DIR: TEST_AGENTS }, prepare: (s) => void (ids = fill(s)) });
  await page.waitForSelector("#view section.group");
  await size(app, page, 900);

  // F-10: two lines of a long note, cut short; one line of a short one.
  await tab(page, "review");
  const said = (id: number) =>
    page.evaluate((id) => {
      const el = document.querySelector<HTMLElement>(`.row[data-task-id='${id}'] .row-said`)!;
      return { height: el.getBoundingClientRect().height, cut: el.scrollHeight > el.clientHeight + 1, tip: el.title };
    }, id);
  assert.deepEqual(await said(ids!.warranty), { height: 32, cut: true, tip: LONG_NOTE }, "two lines of the long one, the rest on its tooltip");
  assert.deepEqual(await said(ids!.short), { height: 16, cut: false, tip: "Tidied it." });

  // F-40: who did it, in words.
  await tab(page, "done");
  const done = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#view .row")].map((row) => ({
      title: row.querySelector(".row-title")!.textContent,
      by: row.querySelector(".row-by")?.textContent ?? null,
      bare: row.querySelector(".row-who.you") !== null,
    })),
  );
  assert.deepEqual(
    done.map((r) => [r.title, r.by, r.bare]),
    [
      ["Return the library books", "by you", false],
      ["Tidy the drafts folder", "by your session", false],
      ["Find the warranty", "by your session", false],
      ["Draft the post", "by Writer", false],
      ["Pay the electricity bill", "by you", false],
    ],
  );

  // F-25: the dropped task's mark is not an empty box, and says what it does.
  const mark = await page.evaluate((id) => {
    const box = document.querySelector<HTMLInputElement>(`.row[data-task-id='${id}'] .row-done`)!;
    const s = getComputedStyle(box);
    return { appearance: s.appearance, mask: s.maskImage !== "none" || s.webkitMaskImage !== "none", tip: box.title, label: box.getAttribute("aria-label") };
  }, ids!.dropped);
  // Batch 11 (G-6): its name for VoiceOver says which task it brings back; its tooltip is as it was.
  assert.deepEqual(mark, { appearance: "none", mask: true, tip: "Bring back", label: "Bring back, Return the library books" });
  await page.click(`.row[data-task-id='${ids!.dropped}'] .row-done`);
  await eventually(() => store.getTask(YOU, ids!.dropped).status === "open", 5_000, "the dropped task to come back");
});
