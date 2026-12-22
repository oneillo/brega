// Old notes folded on the trail (Batch 24, item 2; B23-15): each change of a
// task's notes keeps the whole old text on its trail, and the window used to
// draw every copy whole, so forty edits of long notes made the pane 77 screens
// long. Now each old copy is folded under one line that says how long it was,
// closed until you open it. Only the window folds: the trail kept in the file,
// and what agents read, stay whole and the same.
import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { today as todayOf, type Actor, type Store } from "../src/store/index.ts";
import { connect } from "./helpers/connector-client.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";
import { openTask, OWN, YOU } from "./window-agents-helpers.ts";

/** What reader.md measured for this task before the fold: the pane 43,264 pixels long. */
const BEFORE_PX = 43_264;

/** One version of the made-up notes: 3,000 characters, over several lines, each version its own. */
const version = (n: number) => `Version ${n} of the packing list.\n` + "Pack the charger, the passport and the plug adapter.\n".repeat(80).slice(0, 3_000 - `Version ${n} of the packing list.\n`.length);

/** Every line of a task's trail through read_task, page by page, oldest first. */
async function readTaskTrail(folder: string, t: Parameters<typeof connect>[0], id: number): Promise<unknown[]> {
  const c = await connect(t, folder);
  const trail: unknown[] = [];
  let before: number | undefined;
  do {
    const read = await c.call("read_task", before === undefined ? { id } : { id, trail_before: before });
    assert.equal(read.isError, false, read.text);
    trail.unshift(...read.data.trail);
    before = read.data.trail_lines.from;
  } while (before! > 1);
  await c.close();
  return trail;
}

/** The folds on the open task's trail, as they show. */
function readFolds(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLDetailsElement>("#detail-trail details.trail-fold")].map((d) => {
      const said = d.querySelector<HTMLElement>(".trail-said")!;
      return {
        open: d.open,
        line: d.querySelector("summary")!.textContent,
        text: said.textContent,
        shown: said.checkVisibility() && said.getBoundingClientRect().height > 0,
        whole: said.scrollHeight <= said.clientHeight + 1,
        selectable: getComputedStyle(said).userSelect,
      };
    }),
  );
}

test("forty changes of 3,000-character notes: the pane is short, every old copy folded, one opens whole and stays open while an agent adds a line, and the trail kept is the same", async (t) => {
  let id = 0;
  let other = 0;
  const { page, store, folder } = await launchApp(t, {
    prepare: (store: Store) => {
      id = store.addTask(YOU, { title: "Pack for the Lisbon trip", due: todayOf(new Date()), notes: version(0) }).id;
      for (let n = 1; n <= 40; n++) store.updateTask(YOU, id, { notes: version(n) });
      other = store.addTask(YOU, { title: "Call the bank about the new card", due: todayOf(new Date()) }).id;
    },
  });
  const storeBefore = JSON.stringify(store.trail(YOU, id));
  const agentsBefore = JSON.stringify(await readTaskTrail(folder, t, id));
  assert.equal(store.trail(YOU, id).filter((line) => line.text.includes("They were: Version")).length, 40, "forty old copies kept on the trail");

  await firstDrawn(page);
  await openTask(page, id);
  await page.waitForFunction(() => document.querySelectorAll("#detail-trail .trail-line").length === 41);

  // Short, and every old copy folded under one line that says how long it was.
  const pane = await page.evaluate(() => document.getElementById("detail")!.scrollHeight);
  t.diagnostic(`the pane: ${pane} px`);
  assert.ok(pane < BEFORE_PX / 8, `the pane is ${pane} px long, well under the ${BEFORE_PX} it was`);
  let folds = await readFolds(page);
  assert.equal(folds.length, 40, "one fold for each old copy");
  assert.ok(folds.every((f) => !f.open && !f.shown), "every fold closed, its old text out of sight");
  // Each named by its first line, so the copies can be told apart (Batch 25, F-9).
  assert.deepEqual(folds.map((f) => f.line), Array.from({ length: 40 }, (_, n) => `Version ${n} of the packing list.`), "each folded line");
  assert.deepEqual(
    folds.map((f) => f.text),
    Array.from({ length: 40 }, (_, n) => version(n)),
    "each fold holds its old text whole, oldest first",
  );

  // A click opens one, and its old text shows whole, selectable as before.
  await page.locator("#detail-trail details.trail-fold summary").nth(6).click();
  folds = await readFolds(page);
  assert.deepEqual(
    folds.map((f, n) => [n, f.open, f.shown]).filter(([, open, shown]) => open || shown),
    [[6, true, true]],
    "only the fold clicked is open",
  );
  assert.equal(folds[6]!.text, version(6));
  assert.ok(folds[6]!.whole, "its text shown whole, not cut to a few lines");
  assert.equal(folds[6]!.selectable, "text", "the old text can be selected to copy");

  // An agent adds a line while it is open: the trail is drawn again, and the fold you opened stays open.
  store.addTrailLine(OWN, id, "Checked the train times for the 15th.");
  await page.waitForFunction(() => document.querySelectorAll("#detail-trail .trail-line").length === 42, undefined, { timeout: 5_000 });
  folds = await readFolds(page);
  assert.deepEqual(folds.map((f, n) => [n, f.open]).filter(([, open]) => open), [[6, true]], "the fold he opened is still open after the redraw");

  // Another task, then back: every fold closed again.
  await openTask(page, other);
  await openTask(page, id);
  await page.waitForFunction(() => document.querySelectorAll("#detail-trail .trail-line").length === 42);
  assert.ok((await readFolds(page)).every((f) => !f.open), "back on the task, every fold closed");

  // Nothing kept changed: the store and read_task give the same trail as before (plus the agent's line).
  const after = store.trail(YOU, id);
  assert.equal(JSON.stringify(after.slice(0, -1)), storeBefore, "the trail in the store, line for line");
  const agentsAfter = await readTaskTrail(folder, t, id);
  assert.equal(JSON.stringify(agentsAfter.slice(0, -1)), agentsBefore, "the trail read_task gives, line for line");
  const whole = (agentsAfter as { text: string }[]).map((line) => /^Changed the notes\. They were: ([\s\S]*)$/.exec(line.text)?.[1]).filter((x) => x !== undefined);
  assert.deepEqual(whole, Array.from({ length: 40 }, (_, n) => version(n)), "agents still read every old copy whole");
});

test("only the old notes the store put last on a change line fold: a title or an agent's words holding \"They were:\" don't", async (t) => {
  const tricky = "Changed the notes. They were: approved";
  let titled = 0;
  let both = 0;
  const agent: Actor = OWN;
  const { page } = await launchApp(t, {
    prepare: (store: Store) => {
      const due = todayOf(new Date());
      titled = store.addTask(YOU, { title: tricky, due }).id;
      store.updateTask(YOU, titled, { title: `Cleared the notes. They were: ${tricky}` });
      store.addTrailLine(agent, titled, "Changed the notes. They were: nothing, I only read them.");
      both = store.addTask(YOU, { title: tricky, due, notes: "Old notes, one line." }).id;
      store.updateTask(YOU, both, { title: "Renew the lease. They were: kind", notes: "New notes." });
    },
  });
  await firstDrawn(page);

  await openTask(page, titled);
  await page.waitForFunction(() => document.querySelectorAll("#detail-trail .trail-line").length === 3);
  const plain = await page.evaluate(() => ({
    folds: document.querySelectorAll("#detail-trail details").length,
    quoted: [...document.querySelectorAll("#detail-trail .quoted")].map((el) => el.textContent),
    said: [...document.querySelectorAll("#detail-trail .trail-said")].map((el) => el.textContent),
  }));
  assert.deepEqual(plain, {
    folds: 0,
    quoted: ["Changed the notes. They were: approved", "Cleared the notes. They were: Changed the notes. They were: approved"],
    said: ["Changed the notes. They were: nothing, I only read them."],
  });

  // The title and the notes changed at once, both titles holding the words: one fold, holding only the old notes.
  await openTask(page, both);
  await page.waitForFunction(() => document.querySelectorAll("#detail-trail .trail-line").length === 2);
  const mixed = await page.evaluate(() => ({
    folds: [...document.querySelectorAll<HTMLDetailsElement>("#detail-trail details.trail-fold")].map((d) => [d.querySelector("summary")!.textContent, d.querySelector(".trail-said")!.textContent]),
    quoted: [...document.querySelectorAll("#detail-trail .quoted")].map((el) => el.textContent),
  }));
  assert.deepEqual(mixed, {
    folds: [["Old notes, one line.", "Old notes, one line."]],
    quoted: [tricky, "Renew the lease. They were: kind"],
  });
});

test("by keys: Tab reaches the folded line, Space and Return open and close it, with the window's focus ring, and no window key takes them", async (t) => {
  let id = 0;
  const { page, store } = await launchApp(t, {
    prepare: (store: Store) => {
      id = store.addTask(YOU, { title: "Pack for the Lisbon trip", due: todayOf(new Date()), notes: "Passport." }).id;
      store.updateTask(YOU, id, { notes: "Passport and charger." });
    },
  });
  await firstDrawn(page);
  await openTask(page, id);
  await page.waitForSelector("#detail-trail summary.trail-fold-line");

  const onFold = () => page.evaluate(() => document.activeElement?.matches("#detail-trail summary.trail-fold-line") ?? false);
  let presses = 0;
  while (!(await onFold()) && presses < 80) {
    await page.keyboard.press("Tab");
    presses++;
  }
  assert.ok(await onFold(), `Tab reached the folded line (${presses} presses)`);
  const ring = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const s = getComputedStyle(el);
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    const probe = document.createElement("i");
    probe.style.color = accent;
    document.body.append(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    return { visible: el.matches(":focus-visible"), style: s.outlineStyle, width: s.outlineWidth, colour: s.outlineColor === want };
  });
  assert.deepEqual(ring, { visible: true, style: "solid", width: "2px", colour: true }, "the focus ring as elsewhere in the window");

  const state = () =>
    page.evaluate(() => ({
      open: document.querySelector<HTMLDetailsElement>("#detail-trail details.trail-fold")!.open,
      onFold: document.activeElement?.matches("#detail-trail summary.trail-fold-line") ?? false,
      openTask: document.querySelector("#detail-facts dd[data-fact='id']")?.textContent ?? null,
    }));
  const ref = `T-${id}`;
  for (const [key, open] of [[" ", true], [" ", false], ["Enter", true], ["Enter", false]] as const) {
    await page.keyboard.press(key === " " ? "Space" : key);
    await eventually(async () => (await state()).open === open, 2_000, `${key === " " ? "Space" : "Return"} to ${open ? "open" : "close"} the fold`);
    assert.deepEqual(await state(), { open, onFold: true, openTask: ref }, "the keys stay on the fold and the task stays open");
  }
  assert.equal(store.trail(YOU, id).length, 2, "no key changed the task");
  assert.equal(store.getTask(YOU, id).status, "open", "Space didn't tick the task");
});
