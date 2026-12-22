// The owner's notes of 2026-11-22, in the real app with its window hidden, on a
// throwaway folder:
// - the facts' line ("T-2 · Open · made today, ...") sits right under the
//   title, before anything else, so a task's ID is seen without scrolling;
// - the title reads as plain words until clicked: no box edge or fill until
//   it has the keys, and its first letter on the column's left edge, with
//   the facts' line under it;
// - searching for the ID ("T-2", "t-2", "2") finds the task.
import test from "node:test";
import assert from "node:assert/strict";
import { today as todayOf, type Store } from "../src/store/index.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { openTask } from "./window-edit-helpers.ts";
import { window as YOU } from "./helpers/store-setup.ts";

test("the ID is under the title, the title is plain words until clicked, and search finds the task by its ID", async (t) => {
  const ids: number[] = [];
  const { page } = await launchApp(t, {
    prepare: (s: Store) => {
      const due = todayOf(new Date());
      ids.push(s.addTask(YOU, { title: "Book the vet", due }).id);
      ids.push(s.addTask(YOU, { title: "Garden: order seeds", notes: "A long note.\n".repeat(40), due }).id);
    },
  });
  const [vet, kb] = ids as [number, number];
  await openTask(page, kb);
  await page.waitForFunction((ref) => document.querySelector("#detail-facts dd[data-fact='id']")?.textContent === ref, `T-${kb}`);

  const read = () =>
    page.evaluate(() => {
      const title = document.querySelector<HTMLTextAreaElement>("#detail-fields .edit-title")!;
      const facts = document.getElementById("detail-facts")!;
      const s = getComputedStyle(title);
      const t = title.getBoundingClientRect();
      const f = facts.getBoundingClientRect();
      const notes = document.querySelector("#detail .edit-field-notes")!.getBoundingClientRect();
      const pane = document.getElementById("detail")!.getBoundingClientRect();
      return {
        next: title.nextElementSibling?.id ?? null,
        factsTop: Math.round(f.top - t.bottom),
        factsInView: f.bottom <= pane.bottom,
        factsAboveNotes: f.bottom <= notes.top,
        edge: s.borderTopColor,
        fill: s.backgroundColor,
        // Where the title's words start, against the facts' line and the notes' name.
        textLeft: Math.round(t.left + parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft)),
        factsLeft: Math.round(f.left),
        notesLeft: Math.round(notes.left),
        first: facts.querySelector("dd")?.textContent ?? null,
      };
    });

  const shut = await read();
  assert.equal(shut.next, "detail-facts", "the facts' line comes right after the title");
  assert.ok(shut.factsTop >= -1 && shut.factsTop <= 8, `close under the title: ${shut.factsTop}`);
  assert.ok(shut.factsInView && shut.factsAboveNotes, "seen without scrolling, above the notes");
  assert.equal(shut.first, `T-${kb}`, "its ID first");
  assert.equal(shut.edge, "rgba(0, 0, 0, 0)", "no box edge until clicked");
  assert.equal(shut.fill, "rgba(0, 0, 0, 0)", "no box fill until clicked");
  assert.equal(shut.textLeft, shut.factsLeft, "the title's words start where the facts' line does");
  assert.equal(shut.factsLeft, shut.notesLeft, "on the column's one left edge");

  await page.locator("#detail-fields .edit-title").click();
  const typing = await read();
  assert.notEqual(typing.edge, "rgba(0, 0, 0, 0)", "a box once clicked");
  assert.notEqual(typing.fill, "rgba(0, 0, 0, 0)");
  assert.equal(typing.textLeft, shut.textLeft, "and its words don't move");
  await page.keyboard.press("Escape");

  // Another task opened, then none, then this one again: the line is under its title each time.
  await openTask(page, vet);
  await page.waitForFunction((ref) => document.querySelector("#detail-facts dd[data-fact='id']")?.textContent === ref, `T-${vet}`);
  assert.equal((await read()).next, "detail-facts");

  // Search by its ID, as an agent writes it, in small letters, or as a number.
  for (const words of [`T-${kb}`, `t-${kb}`, String(kb)]) {
    await page.locator(".search-input").fill(words);
    await eventually(
      () => page.evaluate((kb) => Number(document.querySelector<HTMLElement>('.group[data-group="found"] .row')?.dataset.taskId) === kb, kb),
      5_000,
      `"${words}" to find the task first`,
    );
  }
});
