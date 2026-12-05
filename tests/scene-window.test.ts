// The scene in the empty pane (Batch 12, item 1), in the real window, hidden,
// on a throwaway folder: the garita shows while no task is open, on every
// tab and on the first run, and is gone the moment a task opens; it and the
// pane's words sit together in the middle of the pane, both ways, at every
// size and after a divider drag, and alone in the middle on the first run
// (Batch 16, item 2; before, Batch 12 put them at the pane's top left);
// it hides where the pane is too low for it, and there is none without a
// pane; it is decoration, so VoiceOver is given nothing for it, Tab never
// lands on it and a click goes through it to the pane; the window asks the
// network for nothing to draw it; and the day picks the scene, the garita
// on the first run, and midnight changes it with no restart (Batch 16, item
// 3; the window's clock is fixed through TASKS_TEST_NOW), with no other
// scene shown first, not for one frame, as the window loads.
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_LIST, MIN_DETAIL } from "../src/renderer/shell/divider.ts";
import { axTree, nodeFor } from "./helpers/access-tree.ts";
import { eventually, launchApp } from "./helpers/window.ts";
import { FIRST_DAY, SCENES, sceneFor } from "../src/renderer/shell/scenes.ts";
import { addDays } from "../src/store/index.ts";
import { clockTo, NOW_ENV, noonOn, offCentre, sceneIs, sceneNow, sceneShown, sceneWhen, sizeTo, someTasks } from "./scene-helpers.ts";
import { CLI, openTask, TODAY } from "./window-edit-helpers.ts";
import { firstDrawn } from "./window-lists-screen.ts";

const FIRST_RUN = "No tasks yet. Type one in Add a task, or press Control-Option-Space from any app.";

test("the scene shows with no task open, on every tab and on the first run, and is gone while a task is open", async (t) => {
  const { app, page, store } = await launchApp(t);
  await sizeTo(app, page, 900, 640);
  await eventually(async () => (await page.locator("#view .view-empty").textContent()) === FIRST_RUN, 5_000, "the first run");

  // The first run: the pane's words are hidden, and the scene sits in the middle of the pane.
  let now = await sceneWhen(page, (s) => s.shown, "the scene on the first run");
  assert.equal(now.words, null, "the pane's words are hidden on the first run");
  const middle = (b: { l: number; r: number; t: number; b: number }) => ({ x: (b.l + b.r) / 2, y: (b.t + b.b) / 2 });
  assert.ok(Math.abs(middle(now.box!).x - middle(now.pane!).x) <= 1, `across, in the middle: ${JSON.stringify(now)}`);
  assert.ok(Math.abs(middle(now.box!).y - middle(now.pane!).y) <= 1, `down, in the middle: ${middle(now.box!).y} in ${now.pane!.t} to ${now.pane!.b}`);

  // The person's first task: the words come back, and the scene sits 24 under them, the two in the middle together.
  const id = store.addTask(CLI, { title: "Call the bank about the new card", due: TODAY }).id;
  now = await sceneWhen(page, (s) => s.shown && s.words !== null, "the pane's words and the scene");
  assert.ok(Math.abs(now.box!.t - (now.words!.b + 24)) <= 1, `24 under the words: ${now.box!.t - now.words!.b}`);
  assert.deepEqual(offCentre(now), [], "the words and the scene in the middle of the pane");
  assert.equal(await page.locator("#detail-none").textContent(), "Select a task to see its details.", "the drawing adds no words to the pane");

  // A task open: no scene. Closed again: back.
  await openTask(page, id);
  assert.equal((await sceneNow(page)).shown, false, "gone while a task is open");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Escape");
  await page.locator("#detail").waitFor({ state: "hidden" });
  assert.equal((await sceneNow(page)).shown, true, "back when the task closes");

  // The pane is the same beside every tab.
  for (const tab of ["review", "done", "tasks"]) {
    await page.click(`#tabs [data-tab='${tab}']`);
    await page.waitForFunction((k) => document.getElementById("view")!.dataset.tab === k, tab);
    assert.equal((await sceneNow(page)).shown, true, `shown beside ${tab}`);
  }
});

test("the scene and its words sit in the middle of the pane, both ways, at the smallest, a usual and a very wide window, while it is resized and after the divider is dragged", async (t) => {
  const { app, page } = await launchApp(t, { prepare: someTasks });
  await firstDrawn(page);
  const narrowest = DEFAULT_LIST + 1 + MIN_DETAIL;
  // The smallest window that shows the scene, a usual one, a very wide one, and the steps of a resize between them.
  for (const [width, height] of [[narrowest, 460], [1280, 800], [2560, 1440], [1900, 1100], [1100, 700], [narrowest, 520]] as const) {
    await sizeTo(app, page, width, height);
    const now = await sceneNow(page);
    assert.ok(now.shown && now.words, `${width} by ${height}: the scene and its words show`);
    assert.deepEqual(offCentre(now), [], `${width} by ${height}`);
  }
  // The divider dragged both ways: the pane changes width, and they follow its middle.
  await sizeTo(app, page, 1280, 800);
  for (const x of [700, 300, 900]) {
    const line = (await page.locator("#divider").boundingBox())!;
    const y = line.y + 300;
    await page.mouse.move(line.x + line.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 4 });
    await page.mouse.up();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const after = (await page.locator("#divider").boundingBox())!;
    assert.notEqual(after.x, line.x, `the divider moved towards ${x}`);
    const now = await sceneNow(page);
    assert.deepEqual(offCentre(now), [], `the divider at ${after.x}`);
  }
});

test("the scene is little, hides where the pane is too low for it, and there is none without a pane", async (t) => {
  const { app, page } = await launchApp(t, { prepare: someTasks });
  await firstDrawn(page);
  const at = async (width: number, height: number) => {
    await sizeTo(app, page, width, height);
    return sceneNow(page);
  };
  // The lowest window: the pane has 336 inside its padding, too low for the words and the scene.
  let now = await at(1000, 400);
  assert.ok(now.pane, "the pane is there");
  assert.equal(now.shown, false, `hidden in a pane with ${now.room} of room`);
  now = await at(1000, 424);
  assert.equal(now.shown, false, `hidden with ${now.room} of room`);
  // A little higher, and it shows, a third of the room high.
  now = await at(1000, 460);
  assert.equal(now.shown, true, `shown with ${now.room} of room`);
  assert.ok(Math.abs(now.box!.b - now.box!.t - now.room / 3) <= 2, `a third of the room high: ${now.box!.b - now.box!.t} of ${now.room}`);
  // A very large window: no more than 180 high, however much room.
  now = await at(2560, 1440);
  assert.equal(now.shown, true);
  assert.ok(now.box!.b - now.box!.t <= 180.5, `at most 180 high: ${now.box!.b - now.box!.t}`);
  // No pane where the list at its width and the narrowest pane don't fit (757 wide since Batch 15): the list has the window, and there is no scene.
  const narrowest = DEFAULT_LIST + 1 + MIN_DETAIL;
  now = await at(narrowest - 1, 700);
  assert.deepEqual([now.pane, now.shown], [null, false], "no pane, no scene");
  now = await at(narrowest, 700);
  assert.equal(now.shown, true, "the narrowest pane has it");
});

test("the scene is decoration: VoiceOver is given nothing for it, Tab never lands on it, and a click goes through it to the pane", async (t) => {
  const { app, page } = await launchApp(t, { prepare: someTasks });
  await firstDrawn(page);
  await sizeTo(app, page, 900, 640);
  const now = await sceneNow(page);
  assert.equal(now.shown, true);

  // Nothing in the accessibility tree: not the scene, not its drawing, not one of its shapes.
  const nodes = await axTree(page);
  for (const selector of [".detail-scene", ".detail-scene svg", ".detail-scene .stone", ".detail-scene .sky"]) {
    assert.equal(await nodeFor(page, nodes, selector), null, `${selector} is in the accessibility tree`);
  }

  // Tab, from the top, all the way round: never into the scene.
  await page.mouse.click(2, 2);
  const stops: string[] = [];
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { name: "nothing", scene: false };
      return { name: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}.${[...el.classList].join(".")}`, scene: el.closest(".detail-scene") !== null };
    });
    assert.equal(stop.scene, false, `Tab ${i + 1} lands in the scene`);
    if (stops.length > 0 && stop.name === stops[0]) break;
    stops.push(stop.name);
  }
  assert.ok(stops.length >= 5, `Tab went round: ${stops.join(", ")}`);

  // A click on the drawing is the pane's.
  await page.evaluate(() => {
    const pane = document.getElementById("detail-none")!;
    pane.addEventListener("click", (e) => (pane.dataset.clicked = (e.target as Element).id || (e.target as Element).tagName), { once: true });
  });
  const x = (now.box!.l + now.box!.r) / 2;
  const y = (now.box!.t + now.box!.b) / 2;
  assert.equal(await page.evaluate(([px, py]) => document.elementFromPoint(px!, py!)?.id, [x, y]), "detail-none", "the pane is under the pointer");
  await page.mouse.click(x, y);
  assert.equal(await page.evaluate(() => document.getElementById("detail-none")!.dataset.clicked), "detail-none", "the pane got the click");
});

test("the window asks the network for nothing to draw the scene: it comes inside the window's own script", async (t) => {
  const { page } = await launchApp(t, { prepare: someTasks });
  await firstDrawn(page);
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await page.reload();
  await firstDrawn(page);
  await eventually(async () => (await sceneNow(page)).shown, 5_000, "the scene after a reload");
  assert.ok(asked.some((url) => url.endsWith("/app.js")), `the window's own files were asked for: ${asked.join(", ")}`);
  const outside = asked.filter((url) => !url.startsWith("file:") && !url.startsWith("data:"));
  assert.deepEqual(outside, [], "nothing from the network");
  assert.deepEqual(asked.filter((url) => /scene|\.svg$/i.test(new URL(url).pathname.split("/").pop() ?? "")), [], "no file of its own: the drawing is in app.js");
  // Drawn in the page, with nothing in it that could load: no picture, no link, no use of another drawing.
  assert.equal(await page.locator(".detail-scene img, .detail-scene image, .detail-scene use, .detail-scene [href]").count(), 0);
});

test("the day picks the scene, the garita on the first run, and midnight changes it with no restart, with the list's Today", async (t) => {
  const day1 = addDays(FIRST_DAY, 1);
  const day2 = addDays(FIRST_DAY, 2);
  let tomorrows = 0;
  const { app, page, store } = await launchApp(t, { env: { [NOW_ENV]: `${day1}T23:59:58` } });
  await sizeTo(app, page, 1280, 800);
  // The first run, on a day that isn't the garita's: the garita.
  await page.waitForSelector("#view[data-first-run]");
  await sceneIs(page, "garita", "the garita on the first run");
  // The person's first task, due the day after: the day's scene.
  tomorrows = store.addTask(CLI, { title: "Call the bank about the new card", due: day2 }).id;
  await page.waitForSelector("#view:not([data-first-run])");
  await sceneIs(page, sceneFor(day1, false), `${day1}'s scene`);
  assert.equal(await page.locator(`.group[data-group="today"] .row[data-task-id="${tomorrows}"]`).count(), 0, "the task is tomorrow's");
  // Midnight passes. Nothing tells the window: the app's own look for a new day finds it.
  await clockTo(app, `${day2}T00:00:01`, false);
  await sceneIs(page, sceneFor(day2, false), `${day2}'s scene, after midnight`);
  await page.locator(`.group[data-group="today"] .row[data-task-id="${tomorrows}"]`).waitFor({ state: "attached" });
  if (SCENES.length > 1) assert.notEqual(sceneFor(day1, false), sceneFor(day2, false), "a new scene");
  // The same all day, and each day of the round the list's own, in its order.
  for (let i = 0; i < SCENES.length + 1; i++) {
    const day = addDays(FIRST_DAY, i);
    for (const time of ["00:00:01", "12:00:00", "23:59:59"]) {
      await clockTo(app, `${day}T${time}`);
      await sceneIs(page, SCENES[i % SCENES.length]!, `${day} at ${time}`);
    }
  }
  assert.equal(await sceneShown(page), SCENES[SCENES.length % SCENES.length], "round again");
  await clockTo(app, noonOn(FIRST_DAY));
  await sceneIs(page, "garita", "the garita the day it shipped");
});

test("on a day that isn't the garita's, the pane never shows another scene first, not for one frame, from the start of a reload", async (t) => {
  const day = addDays(FIRST_DAY, 3);
  const days = sceneFor(day, false);
  assert.notEqual(days, "garita", "a day with a scene of its own");
  const { app, page } = await launchApp(t, { prepare: someTasks, env: { [NOW_ENV]: noonOn(day) } });
  await sizeTo(app, page, 1280, 800);
  await sceneIs(page, days, `${day}'s scene`);
  // From the page's very start: each frame, and each time the scene changes, what the pane shows.
  await page.addInitScript(() => {
    const seen: { when: string; pane: string | null; scene: string | null; shown: boolean }[] = [];
    (window as unknown as { seenScenes: typeof seen }).seenScenes = seen;
    const look = (when: string) => {
      const scene = document.querySelector<HTMLElement>(".detail-scene");
      const svg = scene?.querySelector("svg");
      const shown = !!svg && svg.getClientRects().length > 0 && getComputedStyle(svg).visibility === "visible";
      seen.push({ when, pane: document.getElementById("body")?.dataset.pane ?? null, scene: scene?.dataset.scene ?? null, shown });
    };
    new MutationObserver(() => look("change")).observe(document, { subtree: true, childList: true, attributes: true });
    const frame = () => {
      look("frame");
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await page.reload();
  await sceneWhen(page, (now) => now.shown, "the scene after a reload");
  assert.equal(await sceneShown(page), days);
  const seen = await page.evaluate(() => (window as unknown as { seenScenes: { when: string; pane: string | null; scene: string | null; shown: boolean }[] }).seenScenes);
  assert.equal(seen[0]?.scene, null, "recorded from before the scene was put in the pane");
  assert.ok(seen.some((s) => s.shown && s.pane === "empty" && s.scene === days), `${days} was seen in the pane`);
  const wrong = seen.filter((s) => s.shown && s.pane === "empty" && s.scene !== days);
  assert.deepEqual(wrong, [], `only ${days} is ever seen in the pane`);
});
