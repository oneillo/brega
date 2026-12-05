// Batch 26, A-3 (B-18), a change to how the person works: Show in Rex on a
// row an agent's session works on no longer takes the title's room. It shows
// while the pointer is on the row or the keys are on it, laid over the right
// end of the row on the title's line, and takes no room otherwise; nothing else on the row moves. In
// the narrowest list it sits on the quiet words' line, under the title,
// never over it (review, R-2). It stays a Tab stop right after its row, and keeps its name for VoiceOver.
// The details keep their own Show in Rex. The window stays hidden, on a
// throwaway data folder, with the test agents and no real Rex.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import type { Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { YOU } from "./security-window-helpers.ts";
import { rowOf, TODAY } from "./window-edit-helpers.ts";

const TITLE = "Summarise the school newsletter for the week";

function working(store: Store): number {
  const id = store.addTask(YOU, { title: TITLE, due: TODAY }).id;
  const { session } = store.startSession(YOU, id, "writer");
  store.setSessionPlace(YOU, session.id, "pane-1");
  store.addTask(YOU, { title: "Call the bank about the new card", due: TODAY, who: "writer" });
  return id;
}

async function size(app: ElectronApplication, page: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

/** The row's parts: where each is, whether the button shows and can be pointed at, and whether the title is cut. */
const look = (page: Page, id: number) =>
  page.evaluate((i) => {
    const row = document.querySelector<HTMLElement>(`#view .row[data-task-id='${i}']`)!;
    const box = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const title = row.querySelector<HTMLElement>(".row-title")!;
    const rex = row.querySelector<HTMLElement>(".row-rex")!;
    const s = getComputedStyle(rex);
    return {
      row: box(row),
      title: box(title),
      who: box(row.querySelector(".row-who")),
      rex: box(rex),
      shows: s.visibility !== "hidden" && Number(s.opacity) > 0,
      pointable: s.pointerEvents !== "none" && s.visibility !== "hidden",
      cut: title.scrollWidth > title.clientWidth + 1,
      meta: box(row.querySelector(".row-meta")),
    };
  }, id);

const away = async (page: Page) => {
  await page.mouse.move(2, 2);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.evaluate(() => new Promise(requestAnimationFrame));
};

test("Show in Rex on a working row shows only with the pointer or the keys on the row, over the title's end, and moves nothing", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, { env: { TASKS_AGENTS_DIR: TEST_AGENTS }, prepare: (s) => void (id = working(s)) });
  await page.waitForSelector("#view section.group", { state: "attached" });
  await page.click(".whose-option[data-whose='agents']");
  await page.locator(`.row[data-task-id='${id}'] .row-rex`).waitFor({ state: "attached" });

  for (const [width, height, where] of [[900, 640, "at 900"], [1280, 800, "at 1280"]] as const) {
    await size(app, page, width, height);
    await away(page);
    const rest = await look(page, id);
    assert.equal(rest.shows, false, `${where}: no Show in Rex with the pointer and keys away`);
    assert.equal(rest.pointable, false, `${where}: nothing there to click by mistake`);
    assert.equal(rest.cut, false, `${where}: the whole title shows`);
    assert.ok(rest.meta!.right - rest.who!.right <= 0.5, `${where}: the button takes no room after Writer's name`);

    // The pointer on the row: it shows, at the row's end where the quiet words end, on the title's line.
    await page.mouse.move(rest.title!.left + 20, (rest.title!.top + rest.title!.bottom) / 2);
    const hover = await look(page, id);
    assert.equal(hover.shows && hover.pointable, true, `${where}: shown with the pointer on the row`);
    assert.ok(Math.abs(hover.rex!.right - hover.meta!.right) <= 0.5, `${where}: at the row's end`);
    assert.ok(hover.rex!.left > hover.title!.left + 120, `${where}: clear of where the title starts, so a click there opens the task`);
    assert.ok(hover.rex!.top >= hover.row!.top && hover.rex!.bottom <= hover.row!.bottom && hover.rex!.top <= hover.title!.top, `${where}: within the row, on the title's line`);
    for (const part of ["row", "title", "who", "meta"] as const) assert.deepEqual(hover[part], rest[part], `${where}: the ${part} doesn't move`);

    // The keys on the row: it shows; Tab goes to it; away from the row, it goes.
    await away(page);
    await rowOf(page, id).focus();
    assert.equal((await look(page, id)).shows, true, `${where}: shown with the keys on the row`);
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).classList.contains("row-rex")), true, `${where}: Tab goes to it`);
    assert.equal((await look(page, id)).shows, true, `${where}: shown with the keys on it`);
    await away(page);
    assert.equal((await look(page, id)).shows, false, `${where}: gone again`);
  }

  // The narrowest list, its quiet words under the title (A-7): on their line,
  // at its end, never over the title (review, R-2). The title reads and
  // clicks the same with the button shown as without: with a task open in
  // the smallest window, and with the divider at its left end.
  await size(app, page, 560, 400);
  await page.click(`.row[data-task-id='${id}'] .row-title`);
  await page.locator("#detail").waitFor({ state: "visible" });
  await narrowClear(page, id, "at 560 with a task open");
  await size(app, page, 900, 640);
  await page.focus("#divider");
  await page.keyboard.press("Home");
  await narrowClear(page, id, "with the divider at its left end");
  // The details keep their own.
  await eventually(() => page.locator("#detail-start .start-show").isVisible(), 5_000, "the details' Show in Rex");
});

/** The points along the middle of the title's line that are the title's own: what a click there reaches. */
const titleReach = (page: Page, id: number) =>
  page.evaluate((i) => {
    const title = document.querySelector<HTMLElement>(`#view .row[data-task-id='${i}'] .row-title`)!;
    const r = title.getBoundingClientRect();
    const y = (r.top + r.bottom) / 2;
    let reached = 0;
    for (let x = Math.ceil(r.left) + 1; x < r.right - 1; x += 2) if (document.elementFromPoint(x, y)?.closest(".row-title") === title) reached += 2;
    return reached;
  }, id);

async function narrowClear(page: Page, id: number, where: string): Promise<void> {
  await away(page);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const rest = await look(page, id);
  assert.ok(rest.row!.right - rest.row!.left < 360, `${where}: the narrowest list (${rest.row!.right - rest.row!.left} px)`);
  assert.ok(rest.meta!.top >= rest.title!.bottom, `${where}: the quiet words under the title`);
  const reachAtRest = await titleReach(page, id);
  // The pointer on the title, then the keys on the row: either way the title keeps its whole line.
  for (const how of ["the pointer", "the keys"] as const) {
    await away(page);
    if (how === "the pointer") await page.mouse.move(rest.title!.left + 20, (rest.title!.top + rest.title!.bottom) / 2);
    else await rowOf(page, id).focus();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const shown = await look(page, id);
    assert.equal(shown.shows && shown.pointable, true, `${where}: shown with ${how} on the row`);
    assert.ok(shown.rex!.top >= shown.title!.bottom - 0.5, `${where}, ${how}: under the title (${shown.rex!.top} against ${shown.title!.bottom}), on the quiet words' line`);
    assert.ok(Math.abs(shown.rex!.right - rest.title!.right) <= 0.5 && shown.rex!.bottom <= shown.row!.bottom + 0.5, `${where}, ${how}: at the row's end, within the row`);
    for (const part of ["row", "title", "who", "meta"] as const) assert.deepEqual(shown[part], rest[part], `${where}, ${how}: the ${part} doesn't move`);
    assert.equal(await titleReach(page, id), reachAtRest, `${where}, ${how}: a click anywhere on the title reaches it, as without the button`);
    assert.equal(shown.cut, rest.cut, `${where}, ${how}: the title shows as much as without the button`);
  }
}
