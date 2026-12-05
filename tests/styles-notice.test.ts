// The notice (Batch 10, F-18): Corillo's look, with a dot that says how it
// went, the accent when it worked and the warning ink when it didn't. One
// that failed (a change the store refused, the quick-add keys taken at first
// open) stays until the person closes it or a newer notice takes its place; one that
// worked goes after 6 seconds, as before. It sits in the list's corner, so it
// never covers a task's details, and in the window's corner when the list
// has the window to itself. In the real app, hidden, on a throwaway folder,
// with the page's clock moved on instead of waited for.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { launchApp } from "./helpers/window.ts";
import { notice, noticeSays, openTask, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { window as YOU } from "./helpers/store-setup.ts";

/** What the notice shows: its words, how it went (by its dot's colour), whether it can be closed, and where it sits. */
const looks = (page: Page) =>
  page.evaluate(() => {
    const el = document.getElementById("notice")!;
    const root = getComputedStyle(document.documentElement);
    const probe = (value: string) => {
      const span = document.createElement("span");
      span.style.color = value;
      document.body.append(span);
      const colour = getComputedStyle(span).color;
      span.remove();
      return colour;
    };
    const dot = el.querySelector(".notice-dot");
    const dotColour = dot ? getComputedStyle(dot).backgroundColor : null;
    const box = el.getBoundingClientRect();
    const pane = document.getElementById("divider")!;
    return {
      words: el.textContent ?? "",
      shown: getComputedStyle(el).display !== "none",
      how: dotColour === null ? "no dot" : dotColour === probe(root.getPropertyValue("--accent")) ? "worked" : dotColour === probe(root.getPropertyValue("--warning-ink")) ? "failed" : dotColour,
      close: el.querySelector("button")?.getAttribute("aria-label") ?? null,
      right: Math.round(box.right),
      paneLeft: getComputedStyle(pane).display === "none" ? null : Math.round(pane.getBoundingClientRect().left),
      window: document.body.clientWidth,
    };
  });

async function size(app: ElectronApplication, page: Page, width: number) {
  await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 640), width);
  await page.waitForFunction((w) => document.body.clientWidth === w, width);
}

test("a notice that failed stays until closed or replaced, one that worked goes after 6 seconds, each with its dot, clear of a task's details", async (t) => {
  let id = 0;
  const { app, page } = await launchApp(t, {
    env: { TASKS_TEST_KEYS_TAKEN: "1" },
    prepare: (store) => void (id = store.addTask(YOU, { title: "Call the bank", due: TODAY }).id),
  });
  await firstDrawn(page);
  await size(app, page, 900);

  // The quick-add keys taken at first open: failed, with a close button, in the list's corner beside the pane.
  await noticeSays(page, /Control-Option-Space is taken/);
  let now = await looks(page);
  assert.deepEqual([now.how, now.close], ["failed", "Close"]);
  assert.ok(now.paneLeft !== null && now.right === now.paneLeft - 16, `it ends 16 pixels short of the pane (${now.right}, the pane at ${now.paneLeft})`);

  // The list alone: in the window's corner.
  await size(app, page, 560);
  await page.waitForFunction(() => getComputedStyle(document.getElementById("divider")!).display === "none");
  now = await looks(page);
  assert.equal(now.right, now.window - 16, "in the window's corner when the list has the window");
  await size(app, page, 900);

  // From here the page's clock is moved on, not waited for.
  await page.clock.install();
  await page.clock.fastForward(60_000);
  assert.match(await notice(page), /Control-Option-Space is taken/, "it stays");
  await page.click("#notice button[aria-label='Close']");
  now = await looks(page);
  assert.deepEqual([now.words, now.shown], ["", false], "closed");

  // A change the store refuses: failed, and it stays.
  await openTask(page, id);
  await page.fill("#detail .edit-title", "x".repeat(501));
  await page.press("#detail .edit-title", "Tab");
  await noticeSays(page, /at most 500 characters/);
  now = await looks(page);
  assert.deepEqual([now.how, now.close], ["failed", "Close"]);
  assert.ok(now.paneLeft !== null && now.right <= now.paneLeft - 16, "it doesn't cover the task's details");
  await page.clock.fastForward(60_000);
  assert.match(await notice(page), /at most 500 characters/, "it stays");

  // One that worked takes its place: the accent dot, no close button, gone after 6 seconds.
  await page.click("#detail .edit-finish");
  await noticeSays(page, /done/);
  now = await looks(page);
  assert.deepEqual([now.how, now.close], ["worked", null]);
  await page.clock.fastForward(5_000);
  assert.match(await notice(page), /done/, "still there after 5 seconds");
  await page.clock.fastForward(1_100);
  now = await looks(page);
  assert.deepEqual([now.words, now.shown], ["", false], "gone after 6");
});
