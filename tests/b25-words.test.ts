// Batch 25, builder W: Start, the menus, Settings, Help and the README,
// after three fresh readers used the app (review/batch-25/findings.md).
// - F-7: on a Mac without Claude Code or Rex, the open task says so in one
//   quiet line, not a warning box, naming every tool missing at once, with
//   the address as plain words; Start's arrow greys with Start.
// - F-11: Start from the Task menu leaves the keys on Show in Rex, as the
//   button's own Space does; once the session stops, they go to Start, not
//   to the row of actions around it.
// - F-12: Rex not running has one wording, with the step to take, for Start
//   and Show in Rex alike; a Show in Rex failure goes once its session ends.
// - F-18: Start's focus ring stands apart from the button, inside each part.
// - F-21: the Task menu greys what can't act on a done task and with an
//   empty list; the tabs and the switch are radio items.
// - F-22: the README says what Brega doesn't do, and that `tasks help`
//   lists the rest; Help says the first in one line.
// - F-27: Settings' Choose is named for what it chooses, a refusal names
//   only what applies to the folder picked, and the window fits its words.
// Hidden windows on throwaway data folders, stand-ins for rex and claude.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";
import { START_NEEDS_BOTH, START_NEEDS_CLAUDE, START_NEEDS_REX, windowStartNeeds } from "../src/main/start.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { failedStartWords, REX_NOT_RUNNING } from "../src/renderer/start/state.ts";
import { refusalWords, WORK_FOLDER_WORDS } from "../src/window/settings.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { removeQuietly, SCRATCH_PREFIX } from "./helpers/scratch.ts";
import { eventually, launchApp, ROOT } from "./helpers/window.ts";
import { stranger } from "./stranger-macs.ts";
import { chooseMenu, CLI, openTask, rowOf, rowShown, TODAY } from "./window-edit-helpers.ts";

const NOWHERE = "/nonexistent/brega-test";

/** A colour as the page computes it ("rgb(1, 2, 3)"), as numbers. */
const rgb = (colour: string) => (/rgba?\(([^)]+)\)/.exec(colour)?.[1] ?? "0,0,0").split(",").map((n) => Number(n.trim()));
/** Contrast of two colours, as WCAG has it. */
function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = rgb(c).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

/** Where the keys are: a selector's element, or null. */
const keysOn = (page: Page, selector: string) => page.evaluate((s) => document.activeElement !== null && document.activeElement === document.querySelector(s), selector);
const keysTo = (page: Page, selector: string, what: string) => eventually(() => keysOn(page, selector), 10_000, `the keys on ${what}`);

test("F-7, F-12 and F-27: the words, for every case (Claude Code, Rex or both missing; Rex not running; each refusal)", () => {
  const needs = (claude: string, rex: string) => windowStartNeeds({ ...process.env, TASKS_CLAUDE: claude, TASKS_REX: rex });
  const present = process.execPath;
  assert.equal(needs(NOWHERE, NOWHERE), START_NEEDS_BOTH);
  assert.equal(needs(NOWHERE, present), START_NEEDS_CLAUDE);
  assert.equal(needs(present, NOWHERE), START_NEEDS_REX);
  assert.equal(needs(present, present), null);
  assert.equal(START_NEEDS_BOTH, "Start needs Claude Code and Rex, which runs the agent's session. Get them at code.claude.com/docs and www.superlogical.com/rex.");
  // The address as plain words, not a link that does nothing.
  for (const words of [START_NEEDS_BOTH, START_NEEDS_CLAUDE, START_NEEDS_REX]) assert.doesNotMatch(words, /https?:\/\//, words);

  // F-12: Start with Rex down says what Show in Rex says, with the step.
  assert.equal(REX_NOT_RUNNING, "Rex isn't running. Open Rex and try again.");
  assert.equal(
    failedStartWords("Writer", "Rex can't be reached (can't reach the Rex server), so nothing was started. Open Rex and try again."),
    `Writer didn't start: ${REX_NOT_RUNNING}`,
  );

  // F-27: the folder picked named, and only what applies to it.
  assert.equal(refusalWords("fenced", "~/.ssh"), "~/.ssh can't be used: agents are kept out of it. Nothing was changed.");
  assert.equal(refusalWords("home", "~"), "Your home folder can't be used: choose a folder inside it. Nothing was changed.");
  assert.equal(refusalWords("outside-home", "/Volumes/Work"), "/Volumes/Work can't be used: it isn't inside your home folder. Nothing was changed.");
  assert.equal(refusalWords("outside-home", "~/way-out"), "~/way-out can't be used: it is a link to a place outside your home folder. Nothing was changed.");
  assert.equal(refusalWords("characters", "~/notes [old]"), '~/notes [old] can\'t be used: its name has "[" in it, which Brega can\'t use. Nothing was changed.');
  assert.equal(refusalWords("characters", "~/desk "), "~/desk  can't be used: its name starts or ends with a space, which Brega can't use. Nothing was changed.");
  assert.equal(WORK_FOLDER_WORDS.chooseName, "Choose the folder sessions work in");
});

test("F-22: the README says what Brega doesn't do and that tasks help lists the rest; Help says the first in one line", () => {
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  const part = /### What Brega doesn't do\n\n((?:- .*\n)+)/.exec(readme);
  assert.ok(part, "a short part of its own");
  const lines = part[1]!.trim().split("\n");
  assert.equal(lines.length, 4);
  // Since Batch 34: "No alerts of its own.", as agents may put a few items in Apple Reminders.
  for (const said of ["No alerts of its own.", "No time of day.", "No phone app and no sync.", "No projects or tags."]) assert.ok(part[1]!.includes(said), said);
  assert.ok(readme.includes("`tasks help` lists the rest of the `tasks` command"), "tasks help");
  // The reviewer's R-15: the commands named are some of what `tasks help` lists, said so, never read as the whole list.
  const named = /`tasks help` lists the rest of the `tasks` command, such as ([a-z, -]+) and ([a-z-]+)\./.exec(readme);
  assert.ok(named, "the commands named as examples, with \"such as\"");
  const listed = [...named[1]!.split(", "), named[2]!];
  // The commands the code knows, as src/cli/args.ts lists them.
  const table = /const COMMANDS[^=]*= \{([\s\S]*?)\n\};/.exec(readFileSync(join(ROOT, "src", "cli", "args.ts"), "utf8"))![1]!;
  const commands = [...table.matchAll(/^\s+"?([a-z-]+)"?: \{/gm)].map((m) => m[1]!);
  for (const name of listed) assert.ok(commands.includes(name), `${name} is a tasks command (${commands.join(", ")})`);
  assert.ok(commands.length > listed.length, "and there are more");
  const lead = /<p class="help-lead">([\s\S]*?)<\/p>/.exec(HELP_BODY)![1]!;
  // Since Batch 34 agents may put a few items in Apple Reminders, so the lead says what stays true: Brega itself alerts nothing.
  assert.ok(lead.includes("holds your tasks and nothing else: no alerts, times of day, phone app, sync, projects or tags."), lead);
});

/** A made-up home with a work folder, a place kept from agents, and a link out of it. */
function madeUp(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX));
  t.after(() => removeQuietly(root));
  const mac = stranger(root);
  mkdirSync(join(mac.home, ".ssh"), { recursive: true });
  mkdirSync(join(root, "elsewhere"));
  symlinkSync(join(root, "elsewhere"), join(mac.home, "way-out"));
  return { ...mac, root };
}

test("F-27: Choose is named for what it chooses, a refusal names the folder and only what applies, and the window is as tall as its words", async (t) => {
  const h = madeUp(t);
  const { app } = await launchApp(t, { folder: h.data, env: { HOME: h.home } });
  t.after(() => removeQuietly(h.root));
  await chooseMenu(app, "settings");
  const page = (await eventually(() => app.windows().find((w) => w.url().endsWith("/settings.html")), 5_000, "Settings"))!;
  await page.waitForFunction(() => document.getElementById("work-note")!.textContent !== "");

  assert.equal(await page.getByRole("button", { name: WORK_FOLDER_WORDS.chooseName }).count(), 1, "VoiceOver hears what Choose chooses");
  assert.equal(await page.locator("#work-choose").textContent(), WORK_FOLDER_WORDS.choose, "the button still reads Choose…");

  /** The window's inside against the page's words: no more room under them than the page's own padding. */
  const fits = async (what: string) => {
    let last = "";
    await eventually(
      async () => {
        const [inside, words] = await Promise.all([
          app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/settings.html"))!.getContentSize()[1]),
          page.evaluate(() => Math.ceil(document.querySelector("main.settings")!.getBoundingClientRect().bottom)),
        ]);
        last = `${inside} tall for words ending at ${words}`;
        return inside === words;
      },
      5_000,
      `${what}: the window as tall as its words`,
    ).catch(() => assert.fail(`${what}: ${last}`));
  };
  await fits("no folder chosen");

  const pickerGives = (folder: string) =>
    app.evaluate(({ dialog }, given) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [given] })) as typeof dialog.showOpenDialog;
    }, folder);
  const refusal = () => page.locator("#work-refused").textContent();
  for (const [folder, words] of [
    [join(h.home, ".ssh"), "~/.ssh can't be used: agents are kept out of it. Nothing was changed."],
    [join(h.home, "way-out"), "~/way-out can't be used: it is a link to a place outside your home folder. Nothing was changed."],
  ] as const) {
    await pickerGives(folder);
    await page.click("#work-choose");
    await eventually(async () => (await refusal()) === words, 5_000, words);
    assert.doesNotMatch(words, /~\/\.claude|~\/\.local/, "no list of other places");
    await fits(`refused ${folder}`);
  }
});

test("F-7: without Claude Code or Rex, a quiet line names both, light and dark, and Start's arrow greys with Start", async (t) => {
  const stand = standIns(t);
  const { page } = await launchApp(t, {
    env: { ...stand.env(), TASKS_CLAUDE: join(NOWHERE, "claude"), TASKS_REX: join(NOWHERE, "rex") },
    prepare: (store) => void store.addTask(CLI, { title: "Call the plumber", due: TODAY }),
  });
  await openTask(page, 1);
  await page.locator("#detail-start .start-off-why").waitFor({ state: "attached" });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const look = await page.evaluate(() => {
      const css = (el: Element) => getComputedStyle(el);
      const box = document.querySelector("#detail-start .start-off")!;
      const why = box.querySelector(".start-off-why")!;
      // What a quiet line looks like in the pane: the soft ink, as Done's line.
      const probe = document.createElement("p");
      probe.style.color = "var(--ink-soft)";
      document.getElementById("detail-start")!.append(probe);
      const soft = css(probe).color;
      probe.remove();
      const start = document.querySelector<HTMLButtonElement>("#detail-start .start-button")!;
      const list = document.querySelector<HTMLSelectElement>("#detail-start .start-pick-list")!;
      const arrow = document.querySelector("#detail-start .start-pick")!;
      return {
        text: why.textContent,
        border: css(box).borderTopWidth,
        background: css(box).backgroundColor,
        weight: css(why).fontWeight,
        colour: css(why).color,
        soft,
        startGreyed: start.disabled,
        listGreyed: list.disabled,
        startFill: css(start).backgroundColor,
        arrowFill: css(arrow).backgroundColor,
        startInk: css(start).color,
        arrowInk: css(arrow).color,
      };
    });
    assert.equal(look.text, START_NEEDS_BOTH, scheme);
    assert.equal(look.border, "0px", `${scheme}: no box`);
    assert.equal(look.background, "rgba(0, 0, 0, 0)", `${scheme}: no fill`);
    assert.equal(look.weight, "400", `${scheme}: not bold`);
    assert.equal(look.colour, look.soft, `${scheme}: the quiet ink`);
    assert.deepEqual([look.startGreyed, look.listGreyed], [true, true], `${scheme}: both parts greyed`);
    assert.deepEqual([look.arrowFill, look.arrowInk], [look.startFill, look.startInk], `${scheme}: the arrow drawn as greyed Start`);
  }
  await page.emulateMedia({ colorScheme: null });
});

test("F-11, F-12 and F-18: Start's ring stands apart; Start from the menu leaves the keys on Show in Rex; Rex down says one thing; once the session stops the failure goes and the keys are on Start", async (t) => {
  const stand = standIns(t);
  stand.claudeMode("wait");
  const { app, page, store } = await launchApp(t, {
    env: stand.env(),
    prepare: (s) => void s.addTask(CLI, { title: "Plan the training block", due: TODAY }),
  });
  await rowShown(page, 1);
  // By keys: onto the row, open it, and into its details, on Start.
  await rowOf(page, 1).focus();
  await page.keyboard.press("Enter");
  await page.locator("#detail-start .start-button").waitFor({ state: "attached" });
  await page.keyboard.press("Enter");
  await keysTo(page, "#detail-start .start-button", "Start");

  // F-18: the ring is inside each part, in a colour that stands apart from the fill, light and dark.
  const ring = (selector: string, box: string) =>
    page.evaluate(
      ([s, b]) => {
        const el = document.querySelector<HTMLElement>(s!)!;
        const css = getComputedStyle(el);
        const fill = getComputedStyle(document.querySelector(b!)!).backgroundColor;
        return { style: css.outlineStyle, width: parseFloat(css.outlineWidth), offset: parseFloat(css.outlineOffset), colour: css.outlineColor, fill };
      },
      [selector, box],
    );
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const start = await ring("#detail-start .start-button", "#detail-start .start-button");
    assert.equal(start.style, "solid", scheme);
    assert.ok(start.offset + start.width <= 0, `${scheme}: drawn inside Start, so it can't run into its arrow (${start.offset}, ${start.width})`);
    assert.ok(contrast(start.colour, start.fill) >= 3, `${scheme}: stands apart from Start's fill (${start.colour} on ${start.fill})`);
  }
  await page.keyboard.press("Tab");
  await keysTo(page, "#detail-start .start-pick-list", "Start's list");
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const arrow = await ring("#detail-start .start-pick", "#detail-start .start-pick");
    assert.ok(arrow.offset + arrow.width <= 0, `${scheme}: inside the arrow`);
    assert.ok(contrast(arrow.colour, arrow.fill) >= 3, `${scheme}: stands apart from the arrow's fill`);
  }
  await page.emulateMedia({ colorScheme: null });

  // F-11: an agent picked on the list by keys, then Task > Start with Agent: the keys go to Show in Rex.
  await page.locator("#detail-start .start-pick-list").selectOption("trainer");
  await eventually(async () => (await page.locator("#detail-start .start-button").textContent()) === "Start with Trainer", 5_000, "Trainer picked");
  await chooseMenu(app, "start");
  await eventually(() => store.sessions(CLI, { taskId: 1 }).length === 1, 10_000, "a session on T-1");
  await keysTo(page, "#detail-start .start-show", "Show in Rex, after Start from the menu");

  // F-12: Show in Rex with Rex not running: one wording, with the step.
  stand.rexMode({ down: true });
  await page.keyboard.press("Enter");
  const said = page.locator("#detail-start .start-said");
  await eventually(async () => (await said.count()) === 1 && (await said.textContent()) === REX_NOT_RUNNING, 10_000, "Show in Rex's words with Rex down");
  assert.ok(await keysOn(page, "#detail-start .start-show"), "the keys still on Show in Rex");

  // Rex back, and the session ends: the old failure goes, and the keys are on Start (F-11), not the row of actions.
  stand.rexMode({});
  stand.release();
  await eventually(async () => (await page.locator("#detail-start .start-show").count()) === 0, 15_000, "the session to end");
  await keysTo(page, "#detail-start .start-button", "Start, after the session stopped");
  assert.equal(await page.locator("#detail-start .start-failed").count(), 0, "no failure left from Show in Rex");

  // F-12: Start with Rex not running says the same, with the agent.
  stand.rexMode({ down: true });
  await page.keyboard.press("Enter");
  await eventually(async () => (await said.textContent()) === `Trainer didn't start: ${REX_NOT_RUNNING}`, 10_000, "Start's words with Rex down");
});

/** Which of View's items are of which kind, and ticked. */
const view = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()!
      .getMenuItemById("view-menu")!
      .submenu!.items.filter((i) => i.type === "radio" || i.type === "checkbox")
      .map((i) => `${i.label}:${i.type}${i.checked ? "*" : ""}`)
      .join(" "),
  );
const enabled = (app: ElectronApplication, ids: string[]) => app.evaluate(({ Menu }, all) => all.filter((id) => Menu.getApplicationMenu()!.getMenuItemById(id)!.enabled), ids);

test("F-21: the tabs and the switch are radio items, ticked as the window shows; a done task and an empty list grey what can't act", async (t) => {
  const { app, page } = await launchApp(t, { prepare: (s) => void s.addTask(CLI, { title: "Call the plumber", due: TODAY }) });
  await rowShown(page, 1);
  const tabs = (ticked: string, whose: string) =>
    ["Tasks", "Review", "Decisions", "Done"].map((l) => `${l}:radio${l === ticked ? "*" : ""}`).concat(["Mine", "Agents", "All"].map((l) => `${l}:radio${l === whose ? "*" : ""}`), ["Show Deferred:checkbox"]).join(" ");
  const ticks = async (want: string, what: string) => {
    let last = "";
    await eventually(async () => (last = await view(app)) === want, 5_000, what).catch(() => assert.equal(last, want, what));
  };
  await ticks(tabs("Tasks", "Mine"), "Tasks and Mine");
  await chooseMenu(app, "show-review");
  await ticks(tabs("Review", ""), "Review, and no switch off Tasks");
  await chooseMenu(app, "show-agents");
  await ticks(tabs("Tasks", "Agents"), "Tasks and Agents");
  await page.locator(".search-input").fill("plumber");
  await ticks(tabs("", ""), "nothing ticked in a search");

  // What the window says reaches the menu: a done task, an empty list. (The window's own part, src/renderer/keys/menu.ts, tells it.)
  const ITEMS = ["open-task", "close-task", "next-task", "previous-task", "start", "mark-done", "drop", "defer-tomorrow", "defer-week", "defer-day"];
  const tell = (state: Record<string, boolean>) => page.evaluate((s) => (window as unknown as { tasks: { menuState(x: unknown): void } }).tasks.menuState(s), state);
  await tell({ open: true, row: false, waiting: false, startOff: false, finished: true, empty: false });
  await eventually(async () => JSON.stringify(await enabled(app, ITEMS)) === JSON.stringify(["open-task", "close-task", "next-task", "previous-task"]), 5_000, "a done task: only moving and closing");
  await tell({ open: false, row: false, waiting: false, startOff: false, finished: false, empty: true });
  await eventually(async () => JSON.stringify(await enabled(app, ITEMS)) === "[]", 5_000, "an empty list, nothing open: nothing");
});

test("F-27, a change to how the person works: Escape closes Settings, and only it", async (t) => {
  const h = madeUp(t);
  const { app } = await launchApp(t, { folder: h.data, env: { HOME: h.home } });
  t.after(() => removeQuietly(h.root));
  await chooseMenu(app, "settings");
  const page = (await eventually(() => app.windows().find((w) => w.url().endsWith("/settings.html")), 5_000, "Settings"))!;
  await page.waitForFunction(() => document.getElementById("work-note")!.textContent !== "");
  // Escape, as the Mac hands the keys to Settings, before the page sees them (the driver's own keys don't pass there).
  const stopped = await app.evaluate(({ BrowserWindow }) => {
    const settings = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/settings.html"))!;
    let prevented = false;
    const input = { type: "keyDown", key: "Escape", code: "Escape", meta: false, alt: false, control: false, shift: false, isAutoRepeat: false };
    settings.webContents.emit("before-input-event", { preventDefault: () => (prevented = true) }, input);
    return prevented;
  });
  assert.equal(stopped, true, "Escape is Settings' own");
  await eventually(async () => (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1, 5_000, "Settings to close");
  assert.ok(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getURL().endsWith("/index.html")), "the main window stays");
});
