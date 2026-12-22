// Batch 25, F-2, a change to how the person works: a task in Review's
// "Finished by agents", open, has its row's Looks good and Reopen at the top
// of its details, the same words doing exactly the same, in place of Bring
// back. In the Done tab the same task keeps Bring back. One hidden app, on a
// throwaway folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { today as todayOf, type Store } from "../src/store/index.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { noticeSays, openTask } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { window as YOU } from "./helpers/store-setup.ts";

const TODAY = todayOf(new Date());

/** The open task's row of actions, by what each says, whether it is above the title, and the row's own buttons. */
const actionsOf = (page: Page, id: number) =>
  page.evaluate((id) => {
    const row = document.querySelector("#detail .task-actions")!;
    const title = document.querySelector("#detail .edit-title")!.getBoundingClientRect();
    const listRow = document.querySelector(`.row[data-task-id='${id}'] .row-actions`);
    return {
      inRow: [...row.querySelectorAll("button")].map((b) => b.textContent),
      above: row.getBoundingClientRect().bottom <= title.top,
      onListRow: listRow ? [...listRow.querySelectorAll("button")].map((b) => b.textContent) : null,
    };
  }, id);


test("F-2: in Review, a finished task's details offer its row's Looks good and Reopen, which do what the row's do; Done keeps Bring back", async (t) => {
  const ids: Record<string, number> = {};
  const { page, store } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s: Store) => {
      for (const [key, title] of [["desks", "Compare three standing desks"], ["intro", "Draft the newsletter intro"]] as const) {
        ids[key] = s.addTask(YOU, { title, due: TODAY }).id;
        const { session } = s.startSession(YOU, ids[key]!, "writer");
        s.finishTask({ kind: "started session", via: "connector", session }, ids[key]!, "Done it.");
        s.endSession(YOU, session.id);
      }
    },
  });
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  await openTask(page, ids.desks!);
  const shown = await eventually(async () => {
    const a = await actionsOf(page, ids.desks!);
    return a.inRow.join() === "Looks good,Reopen" ? a : null;
  }, 5_000, "Looks good and Reopen in the details");
  assert.deepEqual(shown, { inRow: ["Looks good", "Reopen"], above: true, onListRow: ["Looks good", "Reopen"] }, "the row's two, same words, at the top");

  // Looks good in the details: it leaves Review and stays in Done, as from the row.
  await page.click("#detail .task-actions .review-looks-good");
  await eventually(() => !store.getTask(YOU, ids.desks!).toReview, 5_000, "looked at");
  assert.equal(store.getTask(YOU, ids.desks!).status, "done");
  await page.locator(`#view .row[data-task-id='${ids.desks}']`).waitFor({ state: "detached", timeout: 5_000 });

  // Reopen in the details: back on the person's list, theirs, with Writer suggested, as from the row.
  await openTask(page, ids.intro!);
  await page.waitForSelector("#detail .task-actions .review-reopen");
  await page.click("#detail .task-actions .review-reopen");
  await noticeSays(page, 'Reopened "Draft the newsletter intro". It is back on your list.');
  const reopened = store.getTask(YOU, ids.intro!);
  assert.deepEqual([reopened.status, reopened.who, reopened.suggestedAgent], ["open", null, "writer"]);

  // In Done, the task looked at keeps Bring back.
  await page.click(".tab[data-tab='done']");
  await openTask(page, ids.desks!);
  await eventually(async () => (await actionsOf(page, ids.desks!)).inRow.join() === "Bring back", 5_000, "Bring back in Done");
});
