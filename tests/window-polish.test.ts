// The polish pass (Batch 9, item 10): what a careful eye caught, held in
// place, in the real app with its window hidden, on a throwaway folder with
// the test agents:
// - the open task's row of actions is level with the list's first row;
// - "N more" starts its words where the titles above it start;
// - a text button at a row's end (Show in Rex) ends its words where the days
//   end; Review's buttons (Dismiss, Reopen, Clear all), buttons since Batch
//   10 (F-26), end their edges there;
// - Who, Suggested agent and Repeat start their words where a day box does,
//   with the arrow drawn in, clear of the right edge, as Corillo's, and a
//   long name in one ends in "…";
// - the divider shows a 2-pixel line with the keyboard on it;
// - the notice line never stands in front of a button: a click goes through;
// - where each link button goes shows beside every button or under every
//   one, never beside one and under the next.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";
import { addDays, today as todayOf, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { scratchFolder } from "./helpers/scratch.ts";
import { launchApp } from "./helpers/window.ts";
import { unwatchedRun } from "./security-window-helpers.ts";
import { openTask } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";
import { ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";

const TODAY = todayOf(new Date());

async function size(app: ElectronApplication, page: Page, width: number, height = 640) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** Where the words of the first element `selector` finds are drawn: the box of its text, not of the element. */
function wordsAt(page: Page, selector: string) {
  return page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) throw new Error(`Nothing matches ${s}.`);
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    return { left: r.left, right: r.right };
  }, selector);
}

test("the open task's row of actions is level with the list's first row", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, { prepare: (s) => void (id = s.addTask(YOU, { title: "Call the bank", due: TODAY }).id) });
  await firstDrawn(page);
  await size(app, page, 900);
  await openTask(page, id);
  const middles = await page.evaluate(() => {
    const middle = (s: string) => {
      const r = document.querySelector(s)!.getBoundingClientRect();
      return (r.top + r.bottom) / 2;
    };
    return { list: middle("#view .whose-switch"), pane: middle("#detail .task-actions .start-button") };
  });
  assert.ok(Math.abs(middles.list - middles.pane) <= 1, `the switch is centred at ${middles.list}, the row of actions at ${middles.pane}`);
});

test("'N more' starts where the titles start, and a text button at a row's end ends where the days end", async (t) => {
  let running = 0;
  const { app, page } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s: Store) => {
      for (let i = 1; i <= 9; i++) s.addTask(YOU, { title: `Something for today ${i}`, due: TODAY });
      running = s.addTask(YOU, { title: "Draft the intro", due: addDays(TODAY, -1) }).id;
      const { session } = s.startSession(YOU, running, "writer");
      s.setSessionPlace(YOU, session.id, "pane-1");
      s.addTask(YOU, { title: "Renew the registration", due: addDays(TODAY, -2) });
      s.addTask(unwatchedRun(s).run, { title: "Check the new invoices", due: TODAY });
      for (const title of ["Summarise the reading notes", "Tidy the drafts folder"]) {
        const done = s.addTask(OWN, { title, due: TODAY }).id;
        s.finishTask(OWN, done, "Done.");
      }
    },
  });
  await firstDrawn(page);
  await size(app, page, 900);
  await page.click(".whose-option[data-whose='all']");
  await page.waitForSelector("#view .group-more");
  await page.waitForSelector(".row-rex");

  const more = await wordsAt(page, "#view .group-more");
  const title = await wordsAt(page, "#view section.group[data-group='today'] .row-title");
  assert.ok(Math.abs(more.left - title.left) <= 0.5, `"N more" starts at ${more.left}, the titles at ${title.left}`);

  // Show in Rex is a button since Batch 10 (F-20), so its edge; Past due's days, as Today's rows show none (F-19).
  const rexBox = (await page.locator(`.row[data-task-id='${running}'] .row-rex`).boundingBox())!;
  const rex = { right: rexBox.x + rexBox.width };
  const day = await wordsAt(page, "#view section.group[data-group='past_due'] .row-due");
  assert.ok(Math.abs(rex.right - day.right) <= 0.5, `Show in Rex ends at ${rex.right}, the days at ${day.right}`);

  await page.click(".tab[data-tab='review']");
  await waitForScreen(page, (s) => s.tab === "review", "Review");
  // A waiting row's day ends where the Tasks tab's days end: the list keeps its width in every tab.
  // Its Dismiss is under its title since Batch 25 (F-14), starting where the titles start, as Looks good does.
  const waitingDay = await wordsAt(page, "#view section.group[data-group='waiting'] .row-due");
  assert.ok(Math.abs(waitingDay.right - day.right) <= 0.5, `the waiting row's day ends at ${waitingDay.right}, the days at ${day.right}`);
  const dismiss = (await page.locator("#view .row-dismiss").first().boundingBox())!;
  const waitingTitle = await wordsAt(page, "#view section.group[data-group='waiting'] .row-title");
  assert.ok(Math.abs(dismiss.x - waitingTitle.left) <= 0.5, `Dismiss starts at ${dismiss.x}, the title at ${waitingTitle.left}`);

  // The list alone in a narrow window: Review's days end where Clear all does, and the buttons start where the titles start.
  await size(app, page, 560);
  await page.waitForSelector("#view .review-clear-all");
  const finishedDay = await wordsAt(page, "#view section.group[data-group='finished'] .row-day");
  // Clear all is a button: its edge.
  const clearAllBox = (await page.locator("#view .review-clear-all").boundingBox())!;
  const clearAll = { right: clearAllBox.x + clearAllBox.width };
  assert.ok(Math.abs(finishedDay.right - clearAll.right) <= 0.5, `the days end at ${finishedDay.right}, Clear all at ${clearAll.right}`);
  const looksGood = (await page.locator("#view .row-looks-good").first().boundingBox())!;
  const finishedTitle = await wordsAt(page, "#view section.group[data-group='finished'] .row-title");
  assert.ok(Math.abs(looksGood.x - finishedTitle.left) <= 0.5, `Looks good starts at ${looksGood.x}, the title at ${finishedTitle.left}`);
});

test("Who, Suggested agent and Repeat start their words where a day box does, with the arrow drawn in", async (t) => {
  let id = 0;
  // The title matches Writer's words, so Suggested agent says "Writer (a guess)".
  const { app, page } = await launchApp(t, { env: { TASKS_AGENTS_DIR: TEST_AGENTS }, prepare: (s) => void (id = s.addTask(YOU, { title: "Draft the blog post", due: TODAY }).id) });
  await firstDrawn(page);
  await size(app, page, 900);
  await openTask(page, id);
  const looks = await page.evaluate(() => {
    const look = (el: Element) => {
      const s = getComputedStyle(el);
      return { inset: parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth), appearance: s.appearance, arrow: s.backgroundImage, room: parseFloat(s.paddingRight), cut: s.textOverflow };
    };
    return { day: look(document.querySelector("#detail .edit-day")!), lists: [...document.querySelectorAll("#detail-fields select")].map(look) };
  });
  assert.ok(looks.lists.length >= 3, "Who, Suggested agent and Repeat are lists to pick from");
  for (const list of looks.lists) {
    assert.equal(list.appearance, "none", "the Mac's own arrow, which pushes the words in, is not drawn");
    assert.equal(list.inset, looks.day.inset, "the words start where a day box's start");
    assert.match(list.arrow, /svg/, "the arrow is Brega's own");
    assert.ok(list.room >= 20, "the words stop short of the arrow");
    assert.equal(list.cut, "ellipsis", "a long name ends in an ellipsis, never cut mid-letter");
  }
});

test("the divider shows a 2-pixel line with the keyboard on it", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, { prepare: (s) => void (id = s.addTask(YOU, { title: "Call the bank", due: TODAY }).id) });
  await firstDrawn(page);
  await size(app, page, 900);
  await openTask(page, id);
  const quiet = await page.evaluate(() => getComputedStyle(document.getElementById("divider")!).boxShadow);
  assert.equal(quiet, "none", "a 1-pixel line while nothing is on it");
  await page.keyboard.press("Tab");
  await page.focus("#divider");
  const focused = await page.evaluate(() => {
    const divider = document.getElementById("divider")!;
    return { visible: divider.matches(":focus-visible"), shadow: getComputedStyle(divider).boxShadow };
  });
  assert.ok(focused.visible, "the keys are on the divider");
  assert.match(focused.shadow, /1px 0px 0px/, "one more pixel of the accent beside the line");
});

test("the notice line never stands in front of a button: a click goes through it", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, { prepare: (s) => void (id = s.addTask(YOU, { title: "Call the bank", due: TODAY }).id) });
  await firstDrawn(page);
  await size(app, page, 900);
  await openTask(page, id);
  await page.evaluate(() => {
    const notice = document.getElementById("notice")!;
    notice.textContent = "Dropped T-1. It is in Done, where you can bring it back.";
  });
  const under = await page.evaluate(() => {
    const r = document.getElementById("notice")!.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === null ? null : hit.closest("#notice") !== null;
  });
  assert.equal(under, false, "what is under the notice gets the click");
});

/** A home with a file to link to, and a folder standing in for Corillo: nothing real is looked at or opened. */
function linksHome(t: Parameters<typeof scratchFolder>[0]): Record<string, string> {
  const home = scratchFolder(t);
  mkdirSync(join(home, "Documents"));
  writeFileSync(join(home, "Documents", "new-lease-spec.md"), "# New lease spec\n");
  mkdirSync(join(home, "Corillo.app"));
  return { TASKS_LINKS_HOME: home, TASKS_CORILLO: join(home, "Corillo.app") };
}

/** For each link button, whether where it goes shows under it (true) or beside it (false). */
const whereUnder = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#detail .open-link")].map((item) => {
      const button = item.querySelector(".open-button")!.getBoundingClientRect();
      const where = item.querySelector(".open-where")!.getBoundingClientRect();
      return where.top >= button.bottom - 1;
    }),
  );

test("where each link button goes shows beside every button or under every one", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, {
    env: linksHome(t),
    prepare: (s) => {
      const notes = "Comment on it.\n\n~/Documents/new-lease-spec.md\nhttps://example.com/lease/overview";
      id = s.addTask(YOU, { title: "Comment on the new lease spec", due: TODAY, notes }).id;
    },
  });
  await firstDrawn(page);
  await size(app, page, 900);
  await openTask(page, id);
  await page.waitForSelector("#detail .open-link + .open-link");
  // In the first window size the file's path doesn't fit beside its button, so neither shows beside.
  assert.deepEqual(await whereUnder(page), [true, true]);
  // A wide pane has room for both beside their buttons.
  await size(app, page, 1600, 900);
  await page.waitForFunction(() => document.querySelectorAll("#detail .open-links.under").length === 0);
  assert.deepEqual(await whereUnder(page), [false, false]);
  // And narrow again: under both.
  await size(app, page, 900);
  await page.waitForSelector("#detail .open-links.under");
  assert.deepEqual(await whereUnder(page), [true, true]);
});
