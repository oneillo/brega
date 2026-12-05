// Batch 13, item 4 (Batch 11's L-4): Start is greyed, with the reason, when
// the agent it names isn't on this Mac. The agent is the one under Who, or
// the suggested agent when Start would use it. The reason is one plain line
// where a failed Start's line shows, the list beside Start still offers the
// agents that are there, the Task menu's Start is greyed, Command-R says
// why, and VoiceOver reads the reason with the button and the list. The line
// isn't said twice: while Start says it, the line under Who doesn't.
// Throwaway data folder, the test agents, stand-ins for rex and claude, a
// hidden window. Nothing is started.
import test from "node:test";
import assert from "node:assert/strict";
import type { ElectronApplication, Page } from "playwright-core";
import { stateOf, startOffWords } from "../src/renderer/start/state.ts";
import type { Task } from "../src/store/types.ts";
import type { Detail } from "../src/window/contract.ts";
import { axTree } from "./helpers/access-tree.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { CLI, noticeSays, openTask, storeHas, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn, waitForScreen } from "./window-lists-screen.ts";

const OFF = "Ghostwriter isn't an agent on this Mac. Pick another beside Start.";

/** What the top of the open task shows, and what VoiceOver is given for Start's two parts. */
function readStart(page: Page) {
  return page.evaluate(() => {
    const box = document.getElementById("detail-start")!;
    const main = box.querySelector<HTMLButtonElement>(".start-button");
    const list = box.querySelector<HTMLSelectElement>(".start-pick-list");
    const described = (el: Element | null) =>
      (el?.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ");
    const who = document.querySelector<HTMLElement>(".edit-who-note");
    return {
      button: main?.textContent ?? null,
      greyed: main?.disabled ?? null,
      buttonSays: described(main),
      listOn: list ? !list.disabled : null,
      listSays: described(list),
      options: list ? [...list.options].map((o) => `${o.value}${o.disabled ? " (off)" : ""}`) : null,
      off: [...box.querySelectorAll(".start-off")].map((el) => el.textContent),
      failed: box.querySelector(".start-failed")?.textContent ?? null,
      whoNote: who && !who.hidden ? who.textContent : null,
    };
  });
}

type Shown = Awaited<ReturnType<typeof readStart>>;

const waitForStart = (page: Page, check: (s: Shown) => boolean, what: string): Promise<Shown> =>
  eventually(async () => {
    const s = await readStart(page);
    return check(s) ? s : null;
  }, 10_000, what) as Promise<Shown>;

/** Whether the Task menu's Start with Agent can be chosen. */
const menuStartOn = (app: ElectronApplication) => app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("start")!.enabled);

test("Start is greyed with its reason when its agent isn't on this Mac, and its list still offers the agents that are", async (t) => {
  const stand = standIns(t);
  const ids = { who: 0, suggested: 0 };
  const { app, page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (st) => {
      // Kept before Batch 7, when any typed name was taken, or on a Mac with other agents.
      ids.who = st.addTask(CLI, { title: "Sweep the attic", due: TODAY, who: "ghostwriter" }).id;
      ids.suggested = st.addTask(CLI, { title: "Sort the seed packets", due: TODAY, suggestedAgent: "ghostwriter" }).id;
    },
  });
  await firstDrawn(page);
  await page.click(".whose-option[data-whose='all']");
  await waitForScreen(page, (s) => s.whose === "all", "All");

  // Under Who: greyed, the reason once (where a failed Start's line shows), not again under Who.
  await openTask(page, ids.who);
  let start = await waitForStart(page, (s) => s.options !== null && s.options.length > 1, "Start and its list");
  assert.deepEqual(
    { button: start.button, greyed: start.greyed, off: start.off, failed: start.failed, whoNote: start.whoNote },
    { button: "Start with Ghostwriter", greyed: true, off: [OFF], failed: null, whoNote: null },
  );
  // The list still offers every agent this Mac has; the missing one shows as chosen, and can't be chosen again.
  assert.deepEqual(start.options, ["claude", "money-helper", "trainer", "writer", "ghostwriter (off)"]);
  assert.equal(start.listOn, true, "the list beside Start can be used");
  // VoiceOver reads the reason with each part of Start.
  assert.equal(start.buttonSays, OFF);
  assert.equal(start.listSays, OFF);
  const tree = await axTree(page);
  const button = tree.find((n) => n.role === "button" && n.name === "Start with Ghostwriter");
  assert.ok(button, "Start is still in what VoiceOver is given");
  assert.equal(button.description, OFF);
  assert.equal(button.props.disabled, true);
  assert.equal(tree.find((n) => n.role === "combobox" && n.name === "Pick another agent")?.description, OFF);

  // The Task menu's Start is greyed, and Command-R says why instead of failing.
  await eventually(async () => (await menuStartOn(app)) === false, 5_000, "the menu's Start to be greyed");
  await page.locator("#detail-start .task-actions").focus();
  await page.keyboard.press("Meta+r");
  await noticeSays(page, OFF);
  // Tab from the row reaches the list, the first part that can act.
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.className), "start-pick-list");

  // Picking an agent the Mac has hands it to that agent, and Start can be used again.
  await page.selectOption("#detail-start .start-pick-list", "writer");
  await storeHas(store, ids.who, (task) => task.who === "writer", "the pick to be who has it");
  start = await waitForStart(page, (s) => s.button === "Start with Writer", "Start to name the pick");
  assert.deepEqual([start.greyed, start.off, start.buttonSays], [false, [], ""]);
  await eventually(async () => (await menuStartOn(app)) === true, 5_000, "the menu's Start to be on again");

  // As its suggested agent, when Start would use it: the same.
  await openTask(page, ids.suggested);
  start = await waitForStart(page, (s) => s.button === "Start with Ghostwriter" && s.off.length > 0, "the suggested agent's line");
  assert.deepEqual([start.greyed, start.off, start.whoNote, start.listOn], [true, [OFF], null, true]);
  await eventually(async () => (await menuStartOn(app)) === false, 5_000, "the menu's Start to be greyed");
  await page.selectOption("#detail-start .start-pick-list", "claude");
  await storeHas(store, ids.suggested, (task) => task.suggestedAgent === "claude", "the pick to be kept");
  await waitForStart(page, (s) => s.button === "Start with Claude" && s.greyed === false && s.off.length === 0, "Start with Claude, on");

  // Nothing was started, and nothing was tried.
  assert.deepEqual(store.sessions(CLI, {}), []);
  assert.equal(stand.claudeCalls().length, 0);
  assert.equal(stand.rexCalls().filter((c) => c.args.includes("new")).length, 0, "no tab was opened");
});

const AGENTS = [
  { name: "claude", label: "Claude", about: "" },
  { name: "writer", label: "Writer", about: "" },
];

const detail = (more: Partial<Task>): Detail =>
  ({
    task: { id: 1, ref: "T-1", title: "Sweep the attic", notes: "", status: "open", who: null, suggestedAgent: null, waitingForOk: false, handoffAt: null, ...more } as Task,
    trail: [],
    running: null,
    stopped: null,
    startWith: more.who ?? more.suggestedAgent ?? "claude",
    agents: AGENTS,
    guess: null,
    madeIn: null,
    links: [],
  }) as Detail;

test("the reason names the agent the Mac lacks, whatever its capitals, and nothing for one it has", () => {
  assert.equal(startOffWords(detail({ who: "ghostwriter" }), "ghostwriter"), OFF);
  assert.equal(startOffWords(detail({ who: "Writer" }), "Writer"), null, "Writer is the writer");
  assert.equal(startOffWords(detail({}), "claude"), null, "plain Claude is always there");
  assert.equal(startOffWords(detail({ suggestedAgent: "money-helper" }), "money-helper"), "Money helper isn't an agent on this Mac. Pick another beside Start.");
  // Handed to it for later: no day, since it can't start (as before); the reason is Start's line.
  assert.equal(stateOf(detail({ who: "ghostwriter", handoffAt: new Date(Date.now() + 86_400_000).toISOString() }), new Date()), null);
});
