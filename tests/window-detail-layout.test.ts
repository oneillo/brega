// A task's details, laid out (Batch 9, items 5 to 7), in the real
// app with its window hidden, on a throwaway folder with the test agents:
// - every action in one row above the title, in every state a task can be
//   in, Start drawn as one button in two joined parts, Drop last and apart,
//   with a tooltip that says nothing is deleted; Approve the one exception,
//   under the whole title and notes (security review, W-1 and W-2);
// - then the title, the facts (since 2026-11-22), the settings in a compact block, the notes
//   and the trail, in that order on screen and for the keys;
// - each box about as wide as what goes in it, one left edge, and the title
//   and notes stopping at a width that reads well;
// - in a narrow pane, the row wraps and nothing is cut or made smaller.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { HANDOFF_STARTER } from "../src/launch/handoffs.ts";
import { MIN_DETAIL } from "../src/renderer/shell/divider.ts";
import { DROP_TIP } from "../src/renderer/start/index.ts";
import { addDays, today as todayOf, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { findAndOpen, openTask } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

const TODAY = todayOf(new Date());
const AGENTS = { TASKS_AGENTS_DIR: TEST_AGENTS };
const NOTES = "Read the spec before Friday.\n\nThe spec: ~/Documents/new-lease-spec.md\nQuestions: which tasks go in the first set?";

/** The widest a day is written: with its year, on a day of the year that names the most. */
const WIDE_DAY = `${Number(TODAY.slice(0, 4)) + 1}-12-29`;

async function size(app: ElectronApplication, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
}

/**
 * Wait for the narrow pane the narrowest window settles on (MIN_DETAIL). Just
 * after the window shrinks, the list still has its old width until the
 * divider sets it again, and the pane is squeezed for that moment.
 */
const narrowPane = (page: Page) =>
  page.waitForFunction((least) => {
    const width = document.getElementById("detail")!.getBoundingClientRect().width;
    return width >= least - 1 && width <= 320;
  }, MIN_DETAIL);

const detailWidth = (page: Page) => page.evaluate(() => Math.round(document.getElementById("detail")!.getBoundingClientRect().width));

/** Make the details pane about this wide with the divider's keys, as the person would. */
async function paneWidth(page: Page, width: number) {
  await page.focus("#divider");
  for (let i = 0; i < 80; i++) {
    const now = await detailWidth(page);
    if (Math.abs(now - width) < 16) break;
    await page.keyboard.press(now < width ? "ArrowLeft" : "ArrowRight");
  }
  const now = await detailWidth(page);
  assert.ok(Math.abs(now - width) < 16, `the pane is ${now} pixels, not about ${width}`);
  await page.locator("#detail .edit-title").focus(); // Off the divider, so its keys don't wait there.
}

/** Where things are in the details pane, rounded to the pixel. */
function measure(page: Page) {
  return page.evaluate(() => {
    const at = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
    };
    const q = (selector: string) => document.querySelector(`#detail ${selector}`);
    const field = (key: string) => ({ label: at(q(`.edit-field-${key} .edit-label`)), box: at(q(`.edit-field-${key} .edit-value > *`)) });
    const pane = document.getElementById("detail")!;
    const style = getComputedStyle(pane);
    return {
      pane: {
        ...at(pane)!,
        inner: Math.round(pane.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)),
        // What sticks out past the pane's right edge, if anything does.
        overflows:
          pane.scrollWidth > pane.clientWidth
            ? [...pane.querySelectorAll<HTMLElement>("*")]
                .filter((el) => el.getBoundingClientRect().right > pane.getBoundingClientRect().left + pane.clientWidth + 0.5)
                .map((el) => `${el.tagName.toLowerCase()}.${el.className} (${Math.round(el.getBoundingClientRect().width)} wide)`)
                .slice(0, 8)
                .join(", ") || `the pane scrolls ${pane.scrollWidth - pane.clientWidth} pixels`
            : null,
      },
      row: at(q(".task-actions")),
      start: at(q(".start-button")),
      pick: at(q(".start-pick")),
      finish: at(q(".edit-finish")),
      drop: at(q(".edit-drop")),
      title: at(q(".edit-title")),
      grid: at(q(".edit-grid")),
      defer: field("defer"),
      tomorrow: at(q(".edit-defer-to")),
      due: field("due"),
      repeat: field("repeat"),
      who: field("who"),
      suggested: field("suggested"),
      notes: at(q(".edit-notes")),
      facts: at(document.getElementById("detail-facts")),
      trail: at(document.getElementById("detail-trail")),
    };
  });
}

/** The row's controls, in order, by what they say; and the actions anywhere else in the pane. */
function actions(page: Page) {
  return page.evaluate(() => {
    const row = document.querySelector("#detail .task-actions");
    const said = (el: Element) => (el instanceof HTMLSelectElement ? `list: ${el.getAttribute("aria-label")}` : (el.textContent ?? "").trim());
    const inRow = row ? [...row.querySelectorAll("button, select")].map(said) : [];
    const ACTION = /^(Start with|Show in Rex|Mark done|Drop|Bring back|Approve|Dismiss|Looks good|Reopen)/;
    const elsewhere = [...document.querySelectorAll("#detail button")].filter((b) => !row?.contains(b)).map(said).filter((t) => ACTION.test(t));
    const title = document.querySelector("#detail .edit-title")!.getBoundingClientRect();
    const notes = document.querySelector("#detail .edit-notes")!.getBoundingClientRect();
    const approve = document.querySelector("#detail .waiting-approve")?.getBoundingClientRect() ?? null;
    return {
      inRow,
      elsewhere,
      rowAboveTitle: row !== null && row.getBoundingClientRect().bottom <= title.top,
      approveUnderNotes: approve === null ? null : approve.top >= notes.bottom,
    };
  });
}

test("every action on a task is in one row above its title, in each state it can be in, and Approve stays under the notes", async (t) => {
  const ids: Record<string, number> = {};
  const { page } = await launchApp(t, {
    env: AGENTS,
    prepare: (store: Store) => {
      ids.mine = store.addTask(YOU, { title: "Sweep the porch", due: TODAY }).id;
      ids.handed = store.addTask(YOU, { title: "Plan the training block", due: TODAY }).id;
      const nine = new Date(Date.now() + 86_400_000);
      nine.setHours(9, 0, 0, 0);
      store.handOff(YOU, ids.handed, "trainer", nine);
      ids.running = store.addTask(YOU, { title: "Draft the blog intro", due: TODAY }).id;
      const { session } = store.startSession(YOU, ids.running, "writer");
      store.setSessionPlace(YOU, session.id, "pane-1");
      // Made in a hand-off nobody watched: it waits for your OK.
      const inbox = store.addTask(YOU, { title: "Sort the inbox" });
      store.handOff(YOU, inbox.id, "claude");
      const run = store.startSession(HANDOFF_STARTER, inbox.id, "claude", { handoff: true }).session;
      ids.waiting = store.addTask({ kind: "started session", via: "connector", session: run }, { title: "Renew the passports", notes: "Both expire in March." }).id;
      ids.review = store.addTask(OWN, { title: "Summarise the reading notes", due: TODAY }).id;
      store.finishTask(OWN, ids.review, "Wrote the summary.");
      ids.done = store.addTask(YOU, { title: "Pay the electricity bill", due: TODAY }).id;
      store.finishTask(YOU, ids.done);
      ids.dropped = store.addTask(YOU, { title: "Return the library books", due: TODAY }).id;
      store.dropTask(YOU, ids.dropped);
    },
  });
  await firstDrawn(page);

  const expected: [string, string, RegExp[]][] = [
    ["mine", "porch", [/^Start with /, /^list: Pick another agent$/, /^Mark done$/, /^Drop$/]],
    ["handed", "training", [/^Start with Trainer$/, /^list: Pick another agent$/, /^Mark done$/, /^Drop$/]],
    ["running", "blog intro", [/^Show in Rex$/, /^Mark done$/, /^Drop$/]],
    ["waiting", "passports", [/^Mark done$/, /^Drop$/]],
    ["review", "reading notes", [/^Bring back$/]],
    ["done", "electricity", [/^Bring back$/]],
    ["dropped", "library", [/^Bring back$/]],
  ];
  for (const [state, words, want] of expected) {
    await findAndOpen(page, words, ids[state]!);
    const shown = (await eventually(async () => {
      const a = await actions(page);
      return a.inRow.length === want.length && a.inRow.every((text, i) => want[i]!.test(text)) ? a : null;
    }, 5_000, `the ${state} task's row: ${want.join(", ")}`))!;
    assert.equal(shown.rowAboveTitle, true, `${state}: the row is above the title`);
    // Nothing to do on the task anywhere but the row; a waiting task's Approve is the one exception, under its notes.
    if (state === "waiting") {
      assert.deepEqual([shown.elsewhere, shown.approveUnderNotes], [["Approve"], true], "Approve stays under the whole title and notes");
    } else {
      assert.deepEqual(shown.elsewhere, [], `${state}: no action outside the row`);
    }
  }
});

test("Start is one button in two joined parts, Drop is last and apart from Mark done and says nothing is deleted, and the keys go row, title, settings, notes", async (t) => {
  let id = 0;
  const { page } = await launchApp(t, { env: AGENTS, prepare: (s) => void (id = s.addTask(YOU, { title: "Draft the post", due: TODAY, notes: NOTES }).id) });
  await firstDrawn(page);
  await openTask(page, id);
  await page.waitForSelector("#detail .start-button");
  const m = await measure(page);

  // Joined: no gap between the parts, one height, one line.
  assert.equal(m.pick!.left, m.start!.right, "the chevron part starts where the main part ends");
  assert.deepEqual([m.pick!.top, m.pick!.height], [m.start!.top, m.start!.height]);
  assert.ok(m.finish!.left > m.pick!.right, "Mark done comes after Start");
  // Drop: last, at the row's far end, well away from Mark done.
  // Mark done and Drop are one group, so they wrap together (Batch 10, F-27): Drop is its last button.
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("#detail .task-actions button")].at(-1)!.textContent), "Drop");
  assert.equal(m.drop!.right, m.row!.right, "Drop is at the row's far end");
  assert.ok(m.drop!.left - m.finish!.right >= 48, `Drop is ${m.drop!.left - m.finish!.right} pixels from Mark done`);
  const tip = await page.locator("#detail .edit-drop").getAttribute("title");
  assert.equal(tip, DROP_TIP);
  assert.match(tip!, /Done/);
  assert.match(tip!, /bring it back/);

  // Tab from the row's first control to the notes: the row, the title, every setting, then the notes.
  await page.focus("#detail .start-button");
  const order: string[] = [];
  for (let i = 0; i < 30 && order.at(-1) !== "edit-notes"; i++) {
    order.push(await page.evaluate(() => (document.activeElement as HTMLElement).className.split(" ").filter((c) => c !== "primary")[0] ?? ""));
    await page.keyboard.press("Tab");
  }
  const where = (name: string) => order.indexOf(name);
  assert.deepEqual(order.slice(0, 5), ["start-button", "start-pick-list", "edit-finish", "edit-drop", "edit-title"], order.join(", "));
  for (const setting of ["edit-day", "edit-defer-to", "edit-repeat-unit", "edit-agent"]) {
    assert.ok(where(setting) > where("edit-title") && where(setting) < where("edit-notes"), `${setting} between the title and the notes: ${order.join(", ")}`);
  }
  assert.equal(order.at(-1), "edit-notes");
});

test("a done or dropped task offers no Start, Mark done or Drop, and Bring back keeps the keys in the row", async (t) => {
  let id = 0;
  const { page, store } = await launchApp(t, { env: AGENTS, prepare: (s) => void (id = s.addTask(YOU, { title: "Fix the gate", due: TODAY }).id) });
  await firstDrawn(page);
  await openTask(page, id);
  await page.focus("#detail .edit-finish");
  await page.keyboard.press("Enter");
  await eventually(() => store.getTask(YOU, id).status === "done", 5_000, "done");
  const done = (await eventually(async () => {
    const a = await actions(page);
    return a.inRow.join() === "Bring back" ? a : null;
  }, 5_000, "only Bring back"))!;
  assert.deepEqual(done.elsewhere, []);
  assert.equal(await page.locator("#detail .start-button, #detail .start-pick-list").count(), 0, "nothing to start");
  // The keys didn't fall out of the pane, and no other button took them: Tab goes on to Bring back.
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("task-actions")), true);
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Bring back");
});

test("in a narrow pane the row wraps, and nothing in the details is cut, hidden or smaller than in a wide one", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, {
    env: AGENTS,
    // Financial advisor: the longest name Start can show.
    prepare: (s) => void (id = s.addTask(YOU, { title: "Check the pension", due: WIDE_DAY, deferUntil: null, notes: NOTES, suggestedAgent: "financial-advisor" }).id),
  });
  await firstDrawn(page);
  await size(app, 1600, 900);
  await findAndOpen(page, "pension", id);
  await paneWidth(page, 960);
  const wide = await measure(page);

  await size(app, 560, 800);
  await narrowPane(page);
  const narrow = await measure(page);
  assert.equal(narrow.pane.overflows, null, "nothing sticks out of the pane");
  // The row wraps: Drop is on a line of its own, at the far end, and every control shows whole.
  assert.ok(narrow.drop!.top > narrow.start!.top, "the row wraps");
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#detail .task-actions button, #detail .edit-grid button, #detail .edit-grid input, #detail .edit-label")]
      .filter((el) => el.offsetParent !== null && (el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > document.getElementById("detail")!.getBoundingClientRect().right))
      .map((el) => el.textContent || (el as HTMLInputElement).value || el.className),
  );
  assert.deepEqual(cut, [], "nothing cut or past the pane's edge");
  // Nothing smaller: the boxes keep their size, and the notes take the whole width of the pane.
  for (const part of ["defer", "due", "repeat", "who", "suggested"] as const) assert.equal(narrow[part].box!.width, wide[part].box!.width, `${part} keeps its size`);
  assert.equal(narrow.notes!.width, narrow.pane.inner, "the notes take the pane's whole width");
  // The title's box is drawn out past the column by its padding and edge, 9 on each side, so its words start on the column's edge (2026-11-22).
  assert.equal(narrow.title!.width, narrow.pane.inner + 18, "and so does the title");
});

test("each box is about the size of what goes in it, on one left edge, and the title and notes stop at a width that reads well", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, { env: AGENTS, prepare: (s) => void (id = s.addTask(YOU, { title: "Draft the post", due: WIDE_DAY, notes: NOTES }).id) });
  await firstDrawn(page);
  await size(app, 1600, 900);
  await findAndOpen(page, "draft", id);
  const usual = await measure(page);
  await paneWidth(page, 1000);
  const wide = await measure(page);

  for (const m of [usual, wide]) {
    // A day box holds the widest day whole, and is not much wider than it.
    assert.equal(m.defer.box!.width, m.due.box!.width, "Defer until and Due are the same width");
    assert.ok(m.due.box!.width >= 120 && m.due.box!.width <= 180, `a day box is ${m.due.box!.width} pixels`);
    // Repeat, Who and Suggested agent: as wide as the day boxes.
    for (const part of ["repeat", "who", "suggested"] as const) assert.equal(m[part].box!.width, m.due.box!.width, `${part} lines up with the day boxes`);
    // Tomorrow and Next week right beside the box.
    assert.ok(m.tomorrow!.left - m.defer.box!.right <= 16, `Tomorrow is ${m.tomorrow!.left - m.defer.box!.right} pixels from the box`);
    assert.equal(m.tomorrow!.top, m.defer.box!.top);
    // One left edge for every part.
    // The title's box starts 9 before it, so its words start on it (2026-11-22: plain words until clicked).
    for (const part of [m.row, m.grid, m.notes, m.facts, m.trail]) assert.equal(part!.left, m.notes!.left);
    assert.equal(m.title!.left, m.notes!.left - 9);
    assert.equal(m.defer.label!.left, m.notes!.left);
  }
  const whole = await page.locator("#detail .edit-field-due input").evaluate((el: HTMLInputElement) => ({ value: el.value, fits: el.scrollWidth <= el.clientWidth }));
  assert.match(whole.value, /, \d{4}$/, "the day is written with its year");
  assert.equal(whole.fits, true, `"${whole.value}" shows whole in its box`);
  // The boxes don't grow with the pane.
  assert.equal(wide.due.box!.width, usual.due.box!.width);
  // In a wide pane the title, notes, facts and trail stop at a width that reads well (about 100 characters, Batch 25,
  // F-4), and the column sits in the middle of the pane: the room past it is shared on both sides, not left at one.
  for (const part of [wide.notes, wide.facts, wide.trail]) assert.ok(part!.width <= 640, `${part!.width} pixels wide`);
  assert.ok(wide.title!.width <= 640 + 18, `the title's box is ${wide.title!.width} pixels wide`);
  const leftRoom = wide.notes!.left - (wide.pane.left + 16);
  const rightRoom = wide.pane.left + 16 + wide.pane.inner - wide.notes!.right;
  assert.ok(leftRoom > 100 && Math.abs(leftRoom - rightRoom) <= 1, `the room is shared: ${leftRoom} at the left, ${rightRoom} at the right`);
  assert.equal(wide.drop!.right, wide.notes!.right, "the row ends where the notes do");
});

test("top to bottom: the actions, the title, the facts, the settings as a compact block, the notes, the trail; the block keeps its order in a wider pane and folds to one across in a narrow one", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, { env: AGENTS, prepare: (s) => void (id = s.addTask(YOU, { title: "Draft the post", due: addDays(TODAY, 2), notes: NOTES }).id) });
  await firstDrawn(page);
  await findAndOpen(page, "draft", id);

  // In the order the person reads them, on screen and in the page.
  const usual = await measure(page);
  // The facts' line right under the title, so the ID shows without scrolling (2026-11-22; before, after the notes).
  const tops = [usual.row, usual.title, usual.facts, usual.grid, usual.notes, usual.trail].map((p) => p!.top);
  assert.deepEqual(tops, [...tops].sort((a, b) => a - b), `tops: ${tops.join(", ")}`);
  assert.ok(usual.row!.bottom <= usual.title!.top && usual.title!.bottom <= usual.facts!.top && usual.facts!.bottom <= usual.grid!.top && usual.grid!.bottom <= usual.notes!.top && usual.notes!.bottom <= usual.trail!.top);
  // The notes are the widest part.
  for (const part of ["defer", "due", "repeat", "who", "suggested"] as const) assert.ok(usual.notes!.width > usual[part].box!.width);

  // The usual pane: two across. Defer until; Due and Repeat; Who and Suggested agent. Labels line up, columns line up.
  assert.equal(usual.due.label!.top, usual.repeat.label!.top);
  assert.equal(usual.who.label!.top, usual.suggested.label!.top);
  assert.ok(usual.who.label!.top > usual.due.label!.top && usual.due.label!.top > usual.defer.label!.top);
  for (const part of [usual.due.box, usual.who.box]) assert.equal(part!.left, usual.defer.box!.left);
  for (const part of [usual.repeat.box, usual.suggested.box]) assert.equal(part!.left, usual.tomorrow!.left);
  const gap = usual.repeat.box!.left - usual.due.box!.right;
  assert.equal(usual.suggested.box!.left - usual.who.box!.right, gap, "the same gap between columns");

  // A wide pane: the same order and the same two across, nothing moved (Batch 25, F-5; before, Due went beside
  // Defer until and Repeat last).
  await size(app, 1600, 900);
  await paneWidth(page, 900);
  const wide = await measure(page);
  for (const part of ["defer", "due", "repeat", "who", "suggested"] as const) {
    assert.deepEqual(
      [wide[part].label!.top - wide.defer.label!.top, wide[part].box!.left - wide.defer.box!.left],
      [usual[part].label!.top - usual.defer.label!.top, usual[part].box!.left - usual.defer.box!.left],
      `${part} where it is in the usual pane`,
    );
  }

  // A narrow pane: one across, each setting under the last, on the one left edge.
  await size(app, 560, 800);
  await narrowPane(page);
  const narrow = await measure(page);
  const fields = [narrow.defer, narrow.due, narrow.repeat, narrow.who, narrow.suggested];
  for (const f of fields) assert.equal(f.label!.left, narrow.notes!.left);
  const labelTops = fields.map((f) => f.label!.top);
  assert.deepEqual(labelTops, [...labelTops].sort((a, b) => a - b));
  assert.equal(new Set(labelTops).size, fields.length, "one setting to a line");
});

test("Tab goes through the settings in the order the person reads them, row by row, in the usual pane and a wide one, the same order in both", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, { env: AGENTS, prepare: (s) => void (id = s.addTask(YOU, { title: "Draft the post", due: addDays(TODAY, 2), notes: NOTES }).id) });
  await firstDrawn(page);
  await findAndOpen(page, "draft", id);

  /** The settings Tab goes through from the title to the notes, each named once, in turn. */
  const tabOrder = async () => {
    await page.focus("#detail .edit-title");
    const seen: string[] = [];
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      const where = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        if (el.closest(".edit-field-notes")) return "notes";
        return [...(el.closest(".edit-field")?.classList ?? [])].find((c) => c.startsWith("edit-field-"))?.slice("edit-field-".length) ?? el.className;
      });
      if (where === "notes") break;
      if (seen.at(-1) !== where) seen.push(where);
    }
    return seen;
  };
  /** The settings as the person reads them: row by row, left to right. */
  const readingOrder = async () => {
    const m = await measure(page);
    const parts = (["defer", "due", "repeat", "who", "suggested"] as const).map((key) => ({ key, top: m[key].label!.top, left: m[key].label!.left }));
    return parts.sort((a, b) => a.top - b.top || a.left - b.left).map((p) => p.key);
  };

  // The usual pane: two across. Defer until; Due and Repeat; Who and Suggested agent.
  assert.deepEqual(await readingOrder(), ["defer", "due", "repeat", "who", "suggested"]);
  assert.deepEqual(await tabOrder(), await readingOrder(), "in the usual pane");

  // A wide pane: the same order (Batch 25, F-5).
  await size(app, 1600, 900);
  await paneWidth(page, 900);
  assert.deepEqual(await readingOrder(), ["defer", "due", "repeat", "who", "suggested"]);
  assert.deepEqual(await tabOrder(), await readingOrder(), "in a wide pane");
});
