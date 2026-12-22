// The Settings window's page (settings.html, src/main/settings.ts): where
// sessions work, and Choose; then the hand-offs switch; then the two
// Reminders lists. The words are in
// src/window/settings.ts. The folder's calls take nothing: the folder is
// picked in the Mac's own picker, and judged and kept by the main process. A
// list's row sends only what you picked in its menu, which the main process
// checks (src/main/reminder-lists.ts).
import type { ListRole } from "../../reminders/types.ts";
import {
  LIST_NAME_CAP,
  REMINDERS_WORDS as LISTS,
  SCHEDULER_WORDS,
  WORK_FOLDER_WORDS as WORDS,
  type ListChoice,
  type RemindersShown,
  type SchedulerShown,
  type SettingsApi,
  type WorkFolderShown,
} from "../../window/settings.ts";

declare global {
  interface Window {
    settings: SettingsApi;
  }
}

const part = (id: string) => document.getElementById(id)!;
const label = part("work-label");
const value = part("work-folder");
const choose = part("work-choose") as HTMLButtonElement;
const note = part("work-note");
const refused = part("work-refused");
const lost = part("work-lost");

label.textContent = WORDS.label;
choose.textContent = WORDS.choose;
choose.setAttribute("aria-label", WORDS.chooseName);

/** Whether a folder is chosen: without one, hand-offs wait, and the switch's line says so (B40-5). */
let folderChosen = true;

/** The folder now, and the line under it. */
function draw(shown: WorkFolderShown): void {
  folderChosen = shown.folder !== null;
  if (schedulerNow !== null) drawScheduler(schedulerNow);
  value.textContent = shown.folder ?? WORDS.home;
  note.textContent = shown.folder === null ? WORDS.homeNote : WORDS.chosenNote;
  // A folder chosen that can't be used any more is told apart from none chosen (B39-5).
  lost.textContent = shown.lost ?? "";
  lost.hidden = shown.lost === undefined;
}

/** Why the folder picked can't be used, or nothing. */
function say(message: string | null): void {
  refused.textContent = message ?? "";
  refused.hidden = message === null;
}

choose.addEventListener("click", async () => {
  const choice = await window.settings.chooseWorkFolder();
  draw(choice);
  say(choice.message);
});

// The hand-offs row (Batch 38): who starts them on this Mac, in one line,
// and the switch for Brega's own scheduler. Whether it is on comes from the
// main process each time: the launch agent's file is the only record.
const schedulerSwitch = part("scheduler-switch") as HTMLButtonElement;
const schedulerNote = part("scheduler-note");
const schedulerSaid = part("scheduler-said");
const schedulerHeld = part("scheduler-held");
part("scheduler-heading").textContent = SCHEDULER_WORDS.heading;
part("scheduler-label").textContent = SCHEDULER_WORDS.label;
/** A switch is under way: the row waits for its answer. */
let switching = false;
/** What the main process said last. */
let schedulerNow: SchedulerShown | null = null;

function drawScheduler(shown: SchedulerShown): void {
  schedulerNow = shown;
  schedulerSwitch.setAttribute("aria-checked", String(shown.on));
  schedulerSwitch.disabled = switching || !shown.canSwitch;
  schedulerNote.textContent = shown.state === "own" && !folderChosen ? SCHEDULER_WORDS.ownNoFolder : SCHEDULER_WORDS.notes[shown.state];
  // What the last check couldn't do: only ever one of a few fixed lines (B39-3).
  schedulerHeld.textContent = shown.held === null ? "" : SCHEDULER_WORDS.held[shown.held];
  schedulerHeld.hidden = shown.held === null;
  schedulerSaid.textContent = shown.message ?? "";
  schedulerSaid.hidden = shown.message === null;
  part("scheduler").dataset.state = shown.state;
}

schedulerSwitch.addEventListener("click", async () => {
  if (switching || schedulerNow === null) return;
  let shown = schedulerNow;
  switching = true;
  schedulerSwitch.disabled = true;
  try {
    shown = await window.settings.switchScheduler(!shown.on);
  } catch {
    // Drawn as it was.
  } finally {
    switching = false;
    drawScheduler(shown);
    schedulerSwitch.focus();
  }
});

// The Reminders part (Batch 33). Each row's menu: None, your lists (once
// Brega has access; before, the list kept, if any, and "Choose a list…",
// whose pick is what asks macOS), and "New list…", which puts a name box in
// the menu's place. Nothing here asks for access as the window opens.

const ROLES: readonly ListRole[] = ["personal", "shared"];

interface Row {
  menu: HTMLSelectElement;
  form: HTMLFormElement;
  name: HTMLInputElement;
}

const rows = Object.fromEntries(
  ROLES.map((role) => {
    const row: Row = {
      menu: part(`list-${role}`) as HTMLSelectElement,
      form: part(`new-${role}`) as HTMLFormElement,
      name: part(`new-${role}-name`) as HTMLInputElement,
    };
    const named = LISTS.rows[role];
    part(`list-${role}-label`).textContent = named;
    row.name.placeholder = LISTS.namePlaceholder;
    row.name.maxLength = LIST_NAME_CAP;
    row.name.setAttribute("aria-label", LISTS.nameLabel(named));
    const make = part(`new-${role}-make`);
    make.textContent = LISTS.make;
    make.setAttribute("aria-label", LISTS.makeName(named));
    const cancel = part(`new-${role}-cancel`);
    cancel.textContent = LISTS.cancel;
    cancel.setAttribute("aria-label", LISTS.cancelName(named));
    return [role, row];
  }),
) as Record<ListRole, Row>;

part("reminders-heading").textContent = LISTS.heading;
part("reminders-note").textContent = LISTS.sharedNote;
const said = part("reminders-said");

/** What the main process said last. */
let lists: RemindersShown | null = null;
/** A pick is being kept (or access asked): the menus wait. */
let busy = false;

const option = (value: string, text: string) => {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = text;
  return o;
};

/** The menu's value for the row's list now. */
const valueOf = (role: ListRole) => {
  const kept = lists?.[role];
  return kept ? `list:${kept.id}` : "none";
};

/** Fill a row's menu from what the main process said, and show the row's list. */
function fill(role: ListRole): void {
  const { menu } = rows[role];
  const kept = lists?.[role] ?? null;
  const all = lists?.lists ?? null;
  const entries = [option("none", LISTS.none)];
  if (kept && (all === null || kept.gone)) entries.push(option(`list:${kept.id}`, kept.gone ? LISTS.gone(kept.name) : kept.name));
  if (all) for (const l of all) entries.push(option(`list:${l.id}`, l.name));
  else entries.push(option("ask", LISTS.chooseList));
  entries.push(option("new", LISTS.newList));
  menu.replaceChildren(...entries);
  menu.value = valueOf(role);
  menu.disabled = busy || lists === null;
}

/** Both rows and the line under them. A name box open closes. */
function drawLists(shown: RemindersShown): void {
  lists = shown;
  for (const role of ROLES) {
    rows[role].form.hidden = true;
    rows[role].menu.hidden = false;
    fill(role);
  }
  said.textContent = shown.message ?? "";
  said.hidden = shown.message === null;
  part("reminders").dataset.drawn = "";
}

/** While your pick is kept: the menus wait, and the one you used keeps the keys after. */
function wait(on: boolean): void {
  busy = on;
  for (const role of ROLES) {
    rows[role].menu.disabled = on || lists === null;
    for (const b of rows[role].form.querySelectorAll("button")) b.disabled = on;
  }
}

async function pick(role: ListRole, choice: ListChoice): Promise<void> {
  wait(true);
  try {
    drawLists(await window.settings.chooseList(role, choice));
  } catch {
    if (lists) drawLists(lists);
  } finally {
    wait(false);
    rows[role].menu.focus();
  }
}

for (const role of ROLES) {
  const { menu, form, name } = rows[role];
  menu.addEventListener("change", () => {
    const value = menu.value;
    if (value === "new") {
      menu.hidden = true;
      form.hidden = false;
      name.value = "";
      name.focus();
      return;
    }
    void pick(role, value === "none" ? { kind: "none" } : value === "ask" ? { kind: "ask" } : { kind: "list", id: value.slice("list:".length) });
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!busy) void pick(role, { kind: "new", name: name.value });
  });
  part(`new-${role}-cancel`).addEventListener("click", () => {
    form.hidden = true;
    menu.hidden = false;
    menu.value = valueOf(role);
    menu.focus();
  });
}

/** The part as it is now: names changed in Reminders show. Not while you pick or type a name. */
async function refreshLists(): Promise<void> {
  if (busy || ROLES.some((role) => !rows[role].form.hidden)) return;
  const shown = await window.settings.reminders();
  if (!busy && !ROLES.some((role) => !rows[role].form.hidden)) drawLists(shown);
}

// The work folder and the hand-offs row are read again whenever the window
// comes forward: setup can write the file too, and the heartbeat's job can
// change. Reminders is read once, as Settings opens (a name
// changed there shows then), and after each pick: each read starts the
// helper, so not on every focus.
const refresh = async () => {
  draw(await window.settings.workFolder());
  // The heartbeat's job may have been switched on or off meanwhile. Not while a switch is under way.
  const shown = await window.settings.scheduler();
  if (!switching) drawScheduler(shown);
};
window.addEventListener("focus", () => void refresh());
void refresh();
void refreshLists();
