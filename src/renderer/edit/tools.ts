// The tools at the top of the window (#tools): quick add and search. Drawn
// once, never redrawn, so whatever is being typed in them survives every
// refresh.
//
// Quick add: a title, and if its last words name a day ("Call the plumber
// fri"), they become the due day. What it understood shows before anything
// is added ("Due Fri, Nov 20", as the Due box writes days), with a way to
// keep the words in the title. It shows in the top bar, in Search's place,
// while the add box has the keys, so it covers nothing (Batch 10, F-34):
// Search is back as soon as the person leaves the box. One line, level with the
// words typed ("Due Fri, Nov 20 · Keep "fri" in the title"), never without
// "Due" or the words it read, and the day in one form (Batch 25, F-6): it
// takes Search's room and, where that is short, some of the add box's. A
// short date with a slash, bare at the end ("Fix the gate 12/1"), is
// offered, kept in the title until the person makes it due (F-23). A
// task added out of sight has its group's heading lit for a moment
// (src/renderer/lists/). Escape leaves the box and keeps what was typed, as
// every box does (Batch 12). On the window's first run, with no tasks at
// all, the keys start here.
//
// Search: shows every task whose title or notes have the words. Down Arrow
// goes to the first result, and Return opens it (Batch 11's last look, L-7).
// Escape goes back to where the person was.
//
// Where they sit (Batch 10, F-21, Batch 9's idea): when the pane shows, they
// span the details column, starting where it starts and ending where it
// ends (at most its width), so the bar's two halves match what is under
// them, the tabs over the list and the tools over the details. Without the
// pane they follow the tabs. They follow the divider as it moves.
import type { ViewRequest } from "../../window/contract.ts";
import { keysToRow, showWhereAdded } from "../lists/index.ts";
import { FIRST_REQUEST, type Shell } from "../shell/shell.ts";
import { dayLabel, readBareDate, readQuickAdd } from "./days.ts";
import type { Edits } from "./edits.ts";
import { make } from "./dom.ts";
import { addedWords, named } from "./notices.ts";

export interface Tools {
  /** Put the keys in quick add (the shortcut from any app, File > New Task). */
  focusQuickAdd(): void;
  /** Put the keys in search (Command-F, Edit > Find). */
  focusSearch(): void;
  /** Go back from a search to where the person was. False when there was no search. */
  leaveSearch(): boolean;
  /** After every redraw. */
  render(): void;
}

/** How long typing in search pauses before the results are fetched. */
const SEARCH_PAUSE_MS = 150;

export function installTools(shell: Shell, edits: Edits): Tools {
  const input = make("input", "quick-add-input");
  input.type = "text";
  input.placeholder = "Add a task";
  input.setAttribute("aria-label", "Add a task");
  input.spellcheck = true;
  const said = make("span", "quick-add-said");
  const keep = make("button", "link-button quick-add-keep");
  keep.type = "button";
  const hint = make("div", "quick-add-hint");
  hint.setAttribute("role", "status");
  hint.hidden = true;
  hint.append(said, keep);
  const quick = make("div", "quick-add");
  quick.append(input);

  const search = make("input", "search-input");
  search.type = "search";
  search.placeholder = "Search";
  search.setAttribute("aria-label", "Search");
  shell.parts.tools.replaceChildren(quick, hint, search);

  followColumn(shell.parts.tools);

  // Quick add -------------------------------------------------------------

  /** The text the person turned the link on: kept whole, or for a bare short date, made due (F-23). */
  let toggled: string | null = null;
  let adding = false;

  const reading = () => {
    const text = input.value.trim();
    const read = text === "" ? null : readQuickAdd(text, edits.today(), edits.region());
    // A bare short date ("Fix the gate 12/1") is offered, kept in the title until the person makes it due (F-23; B12-R1).
    const bare = read === null && text !== "" ? readBareDate(text, edits.today(), edits.region()) : null;
    const understood = read ?? bare;
    const flipped = toggled === text;
    return { text, understood, whole: understood !== null && (bare !== null ? !flipped : flipped) };
  };

  /** The add box, or the hint's own link, has the keys. */
  const inQuickAdd = () => document.activeElement === input || hint.contains(document.activeElement);

  const showHint = () => {
    const { understood, whole } = reading();
    const show = understood !== null && inQuickAdd();
    // In Search's place, and as wide (edit.css), so the add box doesn't move or narrow (L-1).
    hint.hidden = !show;
    search.hidden = show;
    if (!understood) return;
    // One form of the day, the Due box's ("Thu, Nov 19"), and never without
    // "Due" or the words it read (Batch 25, F-6): the hint takes the room its
    // words need, and Add a task gives it up (edit.css). Where one line
    // can't hold them whole (the smallest window, the narrowest pane), they go
    // on two, the day over the link, and last the day loses its weekday,
    // so nothing is cut (the reviewer's R-4).
    const day = dayLabel(understood.due, edits.today());
    const short = day.replace(/^[^,]+, /, "");
    const quoted = `"${understood.words}"`;
    forms = whole
      ? [
          [`${quoted} stays in the title.`, `Make it due ${day}`, false],
          [`Kept ${quoted}`, `Make it due ${day}`, false],
          [`Kept ${quoted}`, `Make it due ${day}`, true],
          [`Kept ${quoted}`, `Make it due ${short}`, true],
        ]
      : [
          [`Due ${day}`, `Keep ${quoted} in the title`, false],
          [`Due ${day}`, `Keep ${quoted}`, false],
          [`Due ${day}`, `Keep ${quoted} in the title`, true],
          [`Due ${day}`, `Keep ${quoted}`, true],
          [`Due ${short}`, `Keep ${quoted}`, true],
        ];
    fit();
  };
  /** What the hint can say, longest first, and whether on two lines. */
  let forms: [string, string, boolean][] = [];
  /** The longest words that fit, on one line if they can; only if even the shortest don't, the link is cut with "…", its whole words in its tooltip. */
  const fit = () => {
    if (hint.hidden || forms.length === 0) return;
    keep.title = forms[0]![1];
    for (const [saying, keeping, two] of forms) {
      hint.classList.toggle("two-lines", two);
      said.textContent = saying;
      keep.textContent = keeping;
      if (keep.scrollWidth <= keep.clientWidth && said.scrollWidth <= said.clientWidth && hint.scrollWidth <= hint.clientWidth) break;
    }
  };
  // The room changes as the window or the divider does.
  new ResizeObserver(fit).observe(shell.parts.tools);

  const add = async () => {
    const { text, understood, whole } = reading();
    if (text === "" || adding) return;
    const due = understood && !whole ? understood.due : null;
    const title = understood && !whole ? understood.title : text;
    adding = true;
    try {
      const result = await edits.run((task) => `adding ${named(task.title)}`, [{ op: "add", task: due ? { title, due } : { title } }]);
      if (!result?.ok) return;
      // Where it went, so one in a closed group isn't lost (Batch 10, F-3): said first, so the lit heading is brought clear of the notice.
      shell.say(addedWords(result.task, edits.today(), shell.state.request));
      showWhereAdded(shell, result.task.id);
      // Only clear what was added: the person may have typed on while it was sent.
      if (input.value.trim() === text) input.value = "";
      toggled = null;
      showHint();
    } finally {
      adding = false;
    }
  };

  input.addEventListener("input", showHint);
  // Shown while the person is in the box, Search's again when they leave it.
  input.addEventListener("focus", showHint);
  shell.parts.tools.addEventListener("focusout", (event) => {
    const to = event.relatedTarget;
    if (to instanceof Node && (to === input || hint.contains(to))) return;
    hint.hidden = true;
    search.hidden = false;
  });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void add();
    } else if (event.key === "Escape") {
      // Leaves the box keeping what the person typed, as a click away does (Batch 12):
      // nothing is added, and it is there when they come back.
      event.preventDefault();
      input.blur();
    }
  });
  // The keys stay in the box, so Return adds right after.
  keep.addEventListener("mousedown", (event) => event.preventDefault());
  keep.addEventListener("click", () => {
    const { text } = reading();
    toggled = toggled === text ? null : text;
    showHint();
    input.focus();
  });

  // Search ----------------------------------------------------------------

  /** The window has been drawn once: the first run's keys are given then only. */
  let started = false;

  /** Where the person was before searching. */
  let back: ViewRequest | null = null;
  let pause: ReturnType<typeof setTimeout> | undefined;
  /** Typed in, and not yet shown. */
  let typed = false;

  const leaveSearch = () => {
    clearTimeout(pause);
    typed = false;
    search.value = "";
    if (!back) return false;
    const to = back;
    back = null;
    void shell.show(to);
    return true;
  };

  const find = async () => {
    clearTimeout(pause);
    typed = false;
    const words = search.value.trim();
    if (words === "") {
      leaveSearch();
      return;
    }
    if (!back) back = "search" in shell.state.request ? FIRST_REQUEST : shell.state.request;
    await shell.show({ search: words });
  };

  /**
   * Down Arrow or Return in Search (Batch 11's last look, L-7): the keys go
   * to the first result, once the results for the words in the box are
   * shown; Return opens it too. While the person types on, or if nothing is found,
   * the keys stay in the box.
   */
  const toFirst = async (open: boolean) => {
    const words = search.value.trim();
    if (words === "") return;
    const drawn = shell.state.view?.request;
    if (typed || !drawn || !("search" in drawn) || drawn.search !== words) await find();
    const now = shell.state.view?.request;
    if (document.activeElement !== search || search.value.trim() !== words || !now || !("search" in now) || now.search !== words) return;
    const first = shell.parts.view.querySelector<HTMLElement>(".row[data-task-id]");
    if (!first) return;
    const id = Number(first.dataset.taskId);
    keysToRow(shell, id);
    if (open && shell.state.selected !== id) await shell.select(id);
  };

  search.addEventListener("input", () => {
    clearTimeout(pause);
    typed = true;
    pause = setTimeout(() => void find(), SEARCH_PAUSE_MS);
  });
  search.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
    if (plain && (event.key === "Enter" || event.key === "ArrowDown")) {
      event.preventDefault();
      if (!event.repeat) void toFirst(event.key === "Enter");
    } else if (event.key === "Enter") {
      event.preventDefault();
      void find();
    } else if (event.key === "Escape") {
      event.preventDefault();
      leaveSearch();
      search.blur();
    }
  });

  return {
    focusQuickAdd() {
      input.focus();
      input.select();
    },
    focusSearch() {
      search.focus();
      search.select();
    },
    leaveSearch,
    render() {
      // The window's first run, with no tasks at all: the keys start in the add box (F-22).
      if (!started && shell.state.view) {
        started = true;
        if (shell.state.view.firstRun && (document.activeElement === null || document.activeElement === document.body)) input.focus();
      }
      // The person left the search another way (a tab): the box empties.
      if (!("search" in shell.state.request) && document.activeElement !== search && search.value !== "" && !typed) {
        search.value = "";
        back = null;
      }
    },
  };
}

/**
 * Keep the tools over the details column whenever the pane shows: as wide as
 * the open task's fields may grow and no wider than the pane, in the middle
 * of the pane's room as the column is (edit.css, Batch 25, F-4), with a task
 * open or not. style.css places them by data-over and the two numbers.
 */
function followColumn(tools: HTMLElement): void {
  const part = (id: string) => document.getElementById(id);
  const body = part("body");
  const divider = part("divider");
  const detail = part("detail");
  const fields = part("detail-fields");
  const top = part("top");
  if (!body || !divider || !detail || !fields || !top) return;
  const place = () => {
    if (body.dataset.pane === undefined) {
      delete tools.dataset.over;
      return;
    }
    const style = getComputedStyle(detail);
    const most = parseFloat(getComputedStyle(fields).maxWidth) || Infinity;
    const room = divider.getBoundingClientRect().right + parseFloat(style.paddingLeft);
    // The pane's inner end: the open task's scroll bar, if one is kept, is left out.
    const end = detail.hidden ? body.getBoundingClientRect().right - parseFloat(style.paddingRight) : detail.getBoundingClientRect().left + detail.clientLeft + detail.clientWidth - parseFloat(style.paddingRight);
    const width = Math.max(0, Math.min(most, end - room));
    const start = room + Math.max(0, (end - room - width) / 2);
    tools.style.setProperty("--column-left", `${start - top.getBoundingClientRect().left}px`);
    tools.style.setProperty("--column-width", `${width}px`);
    tools.dataset.over = "column";
  };
  const sizes = new ResizeObserver(place);
  for (const el of [document.body, body, divider, detail, part("view")]) if (el) sizes.observe(el);
  new MutationObserver(place).observe(body, { attributes: true, attributeFilter: ["data-pane", "style"] });
  new MutationObserver(place).observe(detail, { attributes: true, attributeFilter: ["hidden"] });
}
