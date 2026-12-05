// Batch 26, A-2 (S-18): a done or dropped task's details, in the real app
// with its window hidden, on a throwaway folder with the test agents:
// - "done" is said once, under the row of actions, not again in the facts;
// - Defer until, Due, Repeat, Who and Suggested agent are plain facts, not
//   boxes and lists to change, each named to VoiceOver as "Due: Tue, Nov 17";
//   one with nothing in it isn't shown;
// - the title and the notes can still be changed;
// - Bring back, or Reopen in Review, gives the settings back at once.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { dayLabel } from "../src/renderer/edit/days.ts";
import { addDays, today as todayOf } from "../src/store/index.ts";
import { axTree } from "./helpers/access-tree.ts";
import { TEST_AGENTS } from "./helpers/connector-client.ts";
import { launchApp } from "./helpers/window.ts";
import { findAndOpen } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { ownSession as AGENT, window as YOU } from "./helpers/store-setup.ts";

const TODAY = todayOf(new Date());
const SETTINGS = ["Defer until", "Due", "Repeat", "Who", "Suggested agent"];

async function size(app: ElectronApplication, page: Page, width: number, height: number) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!), [width, height]);
  await page.waitForFunction(([w, h]) => document.body.clientWidth === w && document.body.clientHeight === h, [width, height]);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** The open task's settings as they show: each one's name and what is written under it, or that it is a control to change. */
function readSettings(page: Page) {
  return page.evaluate(() => {
    const seen = (el: Element) => el.getClientRects().length > 0;
    const grid = document.querySelector<HTMLElement>("#detail-fields .edit-grid")!;
    const fields = [...grid.querySelectorAll<HTMLElement>(".edit-field")].filter(seen);
    const probe = document.createElement("div");
    probe.style.color = "var(--ink)";
    document.body.append(probe);
    const ink = getComputedStyle(probe).color;
    probe.remove();
    /** What a fact shows, its name for VoiceOver (unseen) left out. */
    const words = (fact: HTMLElement) => [...fact.childNodes].filter((n) => !(n instanceof Element && n.classList.contains("edit-fact-name"))).map((n) => n.textContent).join("");
    return {
      grid: seen(grid),
      shown: fields.map((f) => {
        const fact = f.querySelector<HTMLElement>(".edit-fact");
        return [f.querySelector(".edit-label")!.textContent, fact && seen(fact) ? words(fact) : "control"];
      }),
      /** Controls a click or the keys could reach in the settings. */
      usable: [...grid.querySelectorAll<HTMLInputElement>("input, select, button")].filter((c) => seen(c) && !c.disabled).map((c) => c.getAttribute("aria-label") ?? c.textContent),
      /** Facts not in the words' own colour: a fact is read, not greyed. */
      faint: [...grid.querySelectorAll<HTMLElement>(".edit-fact")].filter((f) => seen(f) && getComputedStyle(f).color !== ink).map(words),
      title: !document.querySelector<HTMLTextAreaElement>("#detail-fields .edit-title")!.disabled,
      notes: !document.querySelector<HTMLTextAreaElement>("#detail-fields .edit-notes")!.disabled,
    };
  });
}

/** Positions: each fact inside its setting and the column, starting at its name's left edge, never cut; no two settings overlap. */
function readPlaces(page: Page) {
  return page.evaluate(() => {
    const seen = (el: Element) => el.getClientRects().length > 0;
    const column = document.querySelector("#detail-fields .edit")!.getBoundingClientRect();
    const fields = [...document.querySelectorAll<HTMLElement>("#detail-fields .edit-grid .edit-field")].filter(seen);
    const wrong: string[] = [];
    const rects = fields.map((f) => f.getBoundingClientRect());
    fields.forEach((f, i) => {
      const name = f.querySelector(".edit-label")!;
      const fact = f.querySelector<HTMLElement>(".edit-fact")!;
      const r = fact.getBoundingClientRect();
      const n = name.getBoundingClientRect();
      const box = rects[i]!;
      if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.bottom > box.bottom + 0.5) wrong.push(`${name.textContent}: outside its setting`);
      if (r.right > column.right + 0.5) wrong.push(`${name.textContent}: past the column`);
      if (Math.abs(r.left - n.left) > 0.5) wrong.push(`${name.textContent}: not under its name`);
      if (r.top < n.bottom - 0.5) wrong.push(`${name.textContent}: over its name`);
      if (fact.scrollWidth > fact.clientWidth + 0.5) wrong.push(`${name.textContent}: cut`);
      rects.forEach((o, j) => {
        if (j > i && o.left < box.right - 0.5 && box.left < o.right - 0.5 && o.top < box.bottom - 0.5 && box.top < o.bottom - 0.5) wrong.push(`${name.textContent}: overlaps another`);
      });
    });
    return wrong;
  });
}

/** What VoiceOver is given for the settings: each fact's words, and any control named as a setting. */
async function spoken(page: Page) {
  const nodes = await axTree(page);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const paragraphs = nodes.filter((n) => n.role === "paragraph");
  const said = paragraphs
    .map((p) => nodes.filter((c) => c.parent === p.id && c.role === "StaticText").map((c) => c.name).join(" "))
    .filter((words) => /^(Defer until|Due|Repeat|Who|Suggested agent):/.test(words));
  const controls = nodes.filter((n) => ["textbox", "combobox", "spinbutton", "button"].includes(n.role) && SETTINGS.includes(n.name)).map((n) => `${n.role} ${n.name}`);
  // The names over the facts are not said again on their own.
  const names = nodes.filter((n) => n.role === "StaticText" && SETTINGS.includes(n.name) && byId.get(n.parent ?? "")?.role !== "paragraph").map((n) => n.name);
  return { said, controls, names };
}

/** "done" or "dropped" in the details' top and facts: where it stands, said once. */
const doneSaid = (page: Page) =>
  page.evaluate(() => {
    const text = `${document.querySelector<HTMLElement>("#detail-start")!.innerText}\n${document.querySelector<HTMLElement>("#detail-facts")!.innerText}`;
    return (text.match(/\b(done|dropped)\b/gi) ?? []).length;
  });

test("A-2: a done task says done once, its settings are plain facts until it is brought back, and the title and notes stay open", async (t) => {
  const ids: Record<string, number> = {};
  const deferred = addDays(TODAY, -3);
  const due = addDays(TODAY, -1);
  const { app, page } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s) => {
      ids.done = s.addTask(YOU, {
        title: "Pay the electricity bill",
        deferUntil: deferred,
        due,
        repeat: { every: "week", interval: 2, weekdays: ["mon", "thu"] },
        who: "writer",
        suggestedAgent: "trainer",
      }).id;
      s.finishTask(YOU, ids.done, "Paid online.");
      ids.bare = s.addTask(YOU, { title: "Return the library books" }).id;
      s.dropTask(YOU, ids.bare);
      ids.half = s.addTask(YOU, { title: "Sort the recycling", due }).id;
      s.finishTask(YOU, ids.half);
    },
  });
  await firstDrawn(page);

  for (const [width, height] of [[900, 640], [560, 640]] as const) {
    await size(app, page, width, height);
    await findAndOpen(page, "electricity", ids.done!);
    assert.equal(await doneSaid(page), 1, `${width}: "done" said once`);
    const done = await readSettings(page);
    assert.deepEqual(done.shown, [
      ["Defer until", dayLabel(deferred, TODAY)],
      ["Due", dayLabel(due, TODAY)],
      ["Repeat", "Every 2 weeks on Mon and Thu"],
      ["Who", "Writer"],
      ["Suggested agent", "Trainer"],
    ]);
    assert.deepEqual(done.usable, [], `${width}: nothing in the settings to change`);
    assert.deepEqual([done.title, done.notes], [true, true], "the title and notes stay open");
    assert.deepEqual(await readPlaces(page), [], `${width}: the facts in place`);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      assert.deepEqual((await readSettings(page)).faint, [], `${width}, ${scheme}: the facts in the words' colour`);
    }
    await page.emulateMedia({ colorScheme: "light" });
  }
  const voice = await spoken(page);
  assert.deepEqual(voice.said, [
    `Defer until: ${dayLabel(deferred, TODAY)}`,
    `Due: ${dayLabel(due, TODAY)}`,
    "Repeat: Every 2 weeks on Mon and Thu",
    "Who: Writer",
    "Suggested agent: Trainer",
  ]);
  assert.deepEqual(voice.controls, [], "no box or list to change offered to VoiceOver");
  assert.deepEqual(voice.names, [], "each name said once, with its fact");

  // Only what it holds: a done task with a due day and nothing else shows only Due.
  await findAndOpen(page, "recycling", ids.half!);
  assert.deepEqual((await readSettings(page)).shown, [["Due", dayLabel(due, TODAY)]]);
  // Dropped with nothing set: no settings at all, and "dropped" said once.
  await findAndOpen(page, "library", ids.bare!);
  const bare = await readSettings(page);
  assert.deepEqual([bare.grid, bare.shown], [false, []]);
  assert.equal(await doneSaid(page), 1, '"dropped" said once');

  // Brought back: every setting is a control again at once, holding what the task holds.
  await findAndOpen(page, "electricity", ids.done!);
  await page.click("#detail-start .edit-restore");
  await page.waitForSelector("#detail-fields .edit-day[aria-label='Due']:not(:disabled)", { state: "visible" });
  const back = await readSettings(page);
  assert.deepEqual(back.shown, SETTINGS.map((name) => [name, "control"]));
  assert.ok(back.usable.includes("Due") && back.usable.includes("Who") && back.usable.includes("Suggested agent") && back.usable.includes("Repeat"), back.usable.join(", "));
  assert.equal(await page.inputValue("#detail-fields .edit-day[aria-label='Due']"), dayLabel(due, TODAY));
  assert.equal(await page.inputValue("#detail-fields .edit-agent[aria-label='Who']"), "writer");
  assert.deepEqual((await spoken(page)).said, [], "no facts left for VoiceOver");
});

test("A-2: a task an agent finished, in Review: plain facts, and Reopen gives the settings back at once", async (t) => {
  let id = 0;
  const { page } = await launchApp(t, {
    env: { TASKS_AGENTS_DIR: TEST_AGENTS },
    prepare: (s) => {
      id = s.addTask(AGENT, { title: "Summarise this week's reading notes", due: TODAY }).id;
      s.finishTask(AGENT, id, "Wrote the summary into the weekly update draft.");
    },
  });
  await firstDrawn(page);
  await page.click(".tab[data-tab='review']");
  await page.locator(`.row[data-task-id='${id}']`).click();
  await page.waitForSelector("#detail-start .review-reopen");
  const finished = await readSettings(page);
  assert.deepEqual(finished.shown, [["Due", dayLabel(TODAY, TODAY)]]);
  assert.deepEqual(finished.usable, []);
  await page.click("#detail-start .review-reopen");
  await page.waitForSelector("#detail-fields .edit-day[aria-label='Due']:not(:disabled)", { state: "visible" });
  assert.deepEqual((await readSettings(page)).shown, SETTINGS.map((name) => [name, "control"]));
});
