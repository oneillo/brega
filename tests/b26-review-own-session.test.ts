// Batch 26, A-6 (B-19): work from a session Brega didn't start says "Your
// session", not "An agent": on Review's chip, in Done ("by your session"),
// over the agent's note in the details ("Your session finished it today"),
// on the facts and the trail. Drawn only from what the page already holds
// (the line's `kind`): Brega doesn't know which agent, so no name is shown,
// and the chip says so on its tooltip and to VoiceOver. The chip has no
// agent's colour: an edge of its own, 3:1 or more in light and dark. The
// window runs hidden on a throwaway data folder.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { byName, byWords, finishedBy, handedBackWords, OWN_SESSION_WORDS, rowName, timeWords, type RowFacts } from "../src/renderer/lists/words.ts";
import { finishedByWords } from "../src/renderer/trail/finished.ts";
import { howWords } from "../src/renderer/trail/words.ts";
import type { By, Detail } from "../src/window/contract.ts";
import { asSession, ownSession as OWN, window as YOU } from "./helpers/store-setup.ts";
import { axTree, nameProblems, nodeFor } from "./helpers/access-tree.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { openTask, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const own: By = { kind: "own session", via: "connector", sessionId: null, agent: null, attended: null };
const writer: By = { kind: "started session", via: "connector", sessionId: 1, agent: "writer", attended: true };

test("the words: Your session, by your session, and a tooltip that says Brega doesn't know which agent", () => {
  assert.equal(byName(own), "Your session");
  assert.equal(byName({ ...own, via: "command line" }), "Your session", "at the command line too");
  assert.equal(finishedBy(own), "your session");
  assert.equal(handedBackWords(own), "Handed back by your session");
  assert.equal(OWN_SESSION_WORDS, "An agent in a session you opened. Brega doesn't know which agent.");
  // Its name says where it ran; the trail adds nothing after it, and the tooltip stays the long form.
  assert.equal(howWords(own), "");
  assert.equal(byWords(own), "an agent, in a session you opened yourself");
  // Started from Brega: as before.
  assert.equal(byName(writer), "Writer");
  assert.equal(finishedBy(writer), "Writer");

  const facts: RowFacts = { title: "Compare standing desks", status: "done", agent: null, handedBack: null, working: false, madeBy: null, finishedBy: own, finishedAt: new Date().toISOString(), back: null, repeats: null, due: null };
  assert.equal(rowName(facts, TODAY), "Compare standing desks, done by your session, today");

  const now = new Date(2026, 10, 12, 15, 0);
  const at = new Date(2026, 10, 12, 9, 14).toISOString();
  const detail = { task: { status: "done", finishedAt: at, finishedBy: own }, trail: [] } as unknown as Detail;
  assert.equal(finishedByWords(detail, now), `Your session finished it today, ${timeWords(at)}`);
});

async function scheme(app: ElectronApplication, dark: boolean) {
  await app.evaluate(({ nativeTheme }, d) => void (nativeTheme.themeSource = d ? "dark" : "light"), dark);
  await new Promise((resolve) => setTimeout(resolve, 200));
}

/** The two chips on Review's rows: words, tooltip, colour, size, and contrast as WCAG 2.2 counts it. */
const chips = (page: Page, ownId: number, writerId: number) =>
  page.evaluate(
    ([ownId, writerId]) => {
      const rgb = (css: string) => /\(([^)]*)\)/.exec(css)![1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
      const lum = ([r, g, b]: number[]) => {
        const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
        return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
      };
      const ratio = (x: number, y: number) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      const chip = (id: number) => document.querySelector<HTMLElement>(`.row[data-task-id="${id}"] .row-who`)!;
      const a = chip(ownId);
      const b = chip(writerId);
      let under: Element | null = a.parentElement;
      while (under && rgb(getComputedStyle(under).backgroundColor)[3] === 0) under = under.parentElement;
      const surface = lum(rgb(getComputedStyle(under ?? document.body).backgroundColor));
      const s = getComputedStyle(a);
      const fill = rgb(s.backgroundColor);
      const behind = fill.length > 3 && fill[3] === 0 ? surface : lum(fill);
      const edge = /rgba?\([^)]*\)/.exec(s.boxShadow)?.[0] ?? null;
      const box = (el: Element) => el.getBoundingClientRect();
      const row = box(a.closest(".row")!);
      return {
        text: a.textContent,
        title: a.title,
        colour: a.dataset.colour ?? null,
        writer: [b.textContent, b.dataset.colour ?? null],
        edge: edge === null ? 0 : ratio(lum(rgb(edge)), surface),
        words: ratio(lum(rgb(s.color)), behind),
        sameHeight: Math.abs(box(a).height - box(b).height) < 0.5,
        // At the same height in its row as Writer's is in its own.
        middle: Math.abs(box(a).top - row.top - (box(b).top - box(b.closest(".row")!).top)) < 0.5,
        inRow: box(a).left >= row.left && box(a).right <= row.right,
        cut: a.scrollWidth > a.clientWidth,
      };
    },
    [ownId, writerId] as const,
  );

test("the window: Your session on Review's chip with its own edge, in Done, over its note, on the facts and the trail", async (t) => {
  const ids = { own: 0, writer: 0 };
  const { app, page } = await launchApp(t, {
    prepare: (store) => {
      ids.own = store.addTask(OWN, { title: "Compare standing desks", due: TODAY }).id;
      store.finishTask(OWN, ids.own, "Compared all three.");
      ids.writer = store.addTask(YOU, { title: "Draft the newsletter", due: TODAY }).id;
      const { session } = store.startSession(YOU, ids.writer, "writer");
      store.finishTask(asSession(session), ids.writer, "Drafted it.");
      store.endSession(YOU, session.id);
    },
  });
  await firstDrawn(page);
  await page.click('[data-tab="review"]');
  await page.waitForSelector(`.row[data-task-id="${ids.own}"] .row-who`);

  for (const dark of [false, true]) {
    await scheme(app, dark);
    const c = await chips(page, ids.own, ids.writer);
    const mode = dark ? "dark" : "light";
    assert.deepEqual(
      [c.text, c.title, c.colour, c.writer, c.sameHeight, c.middle, c.inRow, c.cut],
      ["Your session", OWN_SESSION_WORDS, null, ["Writer", "lilac"], true, true, true, false],
      `${mode}: the words, no agent's colour, the same chip shape as Writer's, whole`,
    );
    assert.ok(c.edge >= 3, `${mode}: its edge ${c.edge.toFixed(2)}:1`);
    assert.ok(c.words >= 4.5, `${mode}: its words ${c.words.toFixed(2)}:1`);
  }
  await scheme(app, false);

  // VoiceOver: the chip's words, then what they mean, its tooltip, as its description. Not an
  // image named by it: two such rows would have two of one name (tests/access-names.test.ts).
  // The row reads "done by your session".
  const tree = await axTree(page);
  const node = await nodeFor(page, tree, `.row[data-task-id="${ids.own}"] .row-who`);
  assert.deepEqual([node?.role, node?.description], ["generic", OWN_SESSION_WORDS]);
  assert.deepEqual(tree.filter((n) => n.parent === node?.id).map((n) => [n.role, n.name]), [["StaticText", "Your session"]]);
  assert.deepEqual(nameProblems(tree), [], "no two controls of one name in one place");
  assert.match((await page.locator(`.row[data-task-id="${ids.own}"]`).getAttribute("aria-label")) ?? "", /^Compare standing desks, done by your session, today$/);

  // Opened: over its note, on the facts, and on the trail, with nothing after the name.
  await openTask(page, ids.own);
  await page.waitForSelector("#detail .finished-by-line");
  const pane = await page.evaluate(() => ({
    over: document.querySelector("#detail .finished-by-line")!.textContent!,
    made: document.querySelector('#detail-facts dd[data-fact="made"]')!.textContent!,
    trail: [...document.querySelectorAll("#detail-trail .trail-by")].map((head) => [head.querySelector(".trail-who")!.textContent, head.querySelector(".trail-how")?.textContent ?? null]),
  }));
  // No agent's colour over its note or on the trail's quotes, as on its chip: the plain bar (review, R-3).
  const bars = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#detail .finished-by-said, #detail-trail .trail-said")].map((q) => [q.className, q.dataset.colour ?? null, getComputedStyle(q).borderLeftColor]),
  );
  assert.ok(bars.some(([c]) => c === "finished-by-said") && bars.some(([c]) => c === "trail-said"), JSON.stringify(bars));
  for (const [kind, colour] of bars) assert.equal(colour, null, `${kind}: no agent's colour`);
  assert.ok(bars.every(([, , border]) => border === bars[0]![2]), `one plain bar: ${JSON.stringify(bars)}`);
  assert.match(pane.over, /^Your session finished it today, /);
  assert.match(pane.made, /^made today, .+ by your session$/);
  assert.ok(pane.trail.length >= 2, JSON.stringify(pane.trail));
  for (const [who, how] of pane.trail) assert.deepEqual([who, how], ["Your session", null]);

  // Done: "by your session", in words, as "by you" is.
  await page.click('[data-tab="done"]');
  const by = await eventually(() => page.locator(`.row[data-task-id="${ids.own}"] .row-by`).textContent(), 5_000, "Done's row");
  assert.equal(by, "by your session");
});
