// The window's one source of truth: what is being
// shown (the request), what came back (the view), and which task is open in
// the detail pane. It never touches the store: `window.tasks` is the only way
// out (src/window/contract.ts).
//
// The frame is in index.html. Who fills each part:
// - #tabs, #view and #detail-facts: the lists (src/renderer/lists/, item 2).
//   The three tabs with the Review count, the Mine / Agents / All switch,
//   the groups and their rows, and a task's facts.
// - #tools and #detail-fields: editing (src/renderer/edit/, item 3). Quick
//   add and search, and the parts of a task you can change with finish, drop,
//   bring back and defer.
// Batch 3 adds two:
// - #detail-start: Start with agent (src/renderer/start/, item 1). The
//   Start button, the list of agents, "in progress" and "Show in Rex".
// - #detail-trail: the trail (src/renderer/trail/, item 3), who, when and
//   what, with an agent's own summary set apart. Item 3 also adds to the
//   rows the lists draw (src/renderer/agents/): Review's finished rows with
//   what the agent did and their buttons, and a row an agent is working on now.
// Batch 34 adds #detail-reminder: a reminder waiting for your OK, opened
// (src/renderer/waiting/reminders.ts). It isn't a task, so it has its own
// place in the state (`reminder`): a reminder open means no task is, and the
// other parts draw nothing.
// Batch 36 adds #detail-decision: a decision, opened (src/renderer/decisions/).
// It isn't a task either, so it has its own place in the state (`decision`,
// and what the main process gave for it, `decisionDetail`), as a reminder has.
// Batch 9 adds #detail-none, the pane's one quiet line with no task open
// (NOTHING_OPEN), and the layout (divider.ts), which fits the list and the
// pane to the window after every redraw.
// Each draws only into its own parts, and asks the shell for the rest: show
// another tab, select a task, send a change. On every change (this window's,
// another program's, or a new day) the shell fetches again and both redraw.
//
// Text that an agent may have written is only ever put in the page as text
// (textContent), never as HTML, so it can't add anything to the page.
import type { Change, ChangeResult, DecisionDetail, DecisionId, Detail, TaskId, View, ViewRequest, WindowApi } from "../../window/contract.ts";
import { FILE_FREE_AGAIN, WAITING_FOR_FILE } from "../../window/words.ts";
import { landOn } from "../keys/land.ts";
import { handedBackFirst } from "../lists/index.ts";
import { cross } from "./marks.ts";

export interface ShellState {
  request: ViewRequest;
  view: View | null;
  selected: TaskId | null;
  detail: Detail | null;
  /** The waiting reminder open in the pane, by its number (Batch 34): its row is in the view. Null when none is: never with a task open. */
  reminder: number | null;
  /** The decision open in the pane (Batch 36), only on the Decisions tab. Null when none is: never with a task or a reminder open. */
  decision: DecisionId | null;
  /** All of the open decision, as the main process last gave it. */
  decisionDetail: DecisionDetail | null;
  /**
   * The view drawn last came with changes made outside this window (an agent,
   * the command line) since the one before it, and with none of the window's
   * own: so the lists can say what moved there (Batch 26, A-1). False for a
   * list asked for afresh, and when the window made a change of its own
   * meanwhile.
   */
  outside: boolean;
}

export interface Parts {
  tabs: HTMLElement;
  tools: HTMLElement;
  view: HTMLElement;
  detail: HTMLElement;
  fields: HTMLElement;
  facts: HTMLElement;
  start: HTMLElement;
  trail: HTMLElement;
  /** A waiting reminder, opened (Batch 34). */
  reminder: HTMLElement;
  /** A decision, opened (Batch 36). */
  decision: HTMLElement;
  notice: HTMLElement;
}

export interface Shell {
  readonly api: WindowApi;
  readonly parts: Parts;
  readonly state: Readonly<ShellState>;
  /** Show another tab, another position of the switch, or a search. */
  show(request: ViewRequest): Promise<void>;
  /** Open a task in the detail pane, or close it (null). */
  select(id: TaskId | null): Promise<void>;
  /** Open a waiting reminder in the detail pane, or close it (null). Opening one closes the open task (Batch 34). */
  openReminder(id: number | null): Promise<void>;
  /** Open a decision in the detail pane, or close it (null). Opening one closes the open task or reminder (Batch 36). */
  openDecision(id: DecisionId | null): Promise<void>;
  /** Send a change. A refusal is said in the notice line. Either way, the window is fetched again. */
  change(change: Change): Promise<ChangeResult>;
  /**
   * A short line in the list's corner ("Undone", or why a change was
   * refused), with a dot that says how it went. One that failed stays until
   * the person closes it, another takes its place, or a later change works; one that
   * worked goes after NOTICE_MS (Batch 10, F-18), counted from when the
   * pointer and the keys leave it (Batch 12). The list keeps room at its
   * end for it, so its last rows can be scrolled clear of it (review R-7).
   *
   * One that worked, said without Undo, goes as soon as it stops being true
   * where it shows: another task opens or the open one closes, or another
   * tab or a search shows (Batch 25, F-10). One said with Undo keeps its few
   * seconds, as before (the reviewer's R-5). One that failed stays.
   *
   * One that worked and is about a change Command-Z would take back has an
   * Undo button (Batch 12, item 3): `undo`, or when it isn't given, what
   * `undoFor` offers for the change just made. Null: none.
   */
  say(text: string, how?: NoticeKind, undo?: Undo | null): void;
  /**
   * What editing offers a notice said right after a change it made (edits.ts):
   * the way to take that change back, or null. Asked once for each notice.
   */
  undoFor: (() => Undo | null) | null;
  /** Take the Undo button off the notice showing: a newer change, or an undo, means it would take back something else. */
  dropUndo(): void;
  /** Fetch everything again and redraw. */
  reload(): Promise<void>;
}

/**
 * How a notice went: "worked" (the accent dot), "failed" (the warning ink,
 * and it stays until closed), or "waiting" for the tasks file (a ring, and it
 * stays until the answer takes its place: review R-6).
 */
export type NoticeKind = "worked" | "failed" | "waiting";

/** What a notice's Undo button does when pressed: what Command-Z does (edits.ts). */
export type Undo = () => void;

/** How long a notice that worked stays, once the pointer and the keys are off it. */
export const NOTICE_MS = 6_000;

/** The word on a notice's Undo button. */
const UNDO_LABEL = "Undo";
/** The notice's words, which its Undo button is about. */
const NOTICE_WORDS_ID = "notice-words";

/** From the notice's top to the window's foot, past its height: the 16 under it, and 8 of air over it. */
const NOTICE_GAP = 24;
/** The room the list always keeps at its end: a notice of one line (42 high) and NOTICE_GAP. In step with style.css. */
const ONE_LINE_ROOM = 66;

const part = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`The page has no #${id}.`);
  return el;
};

/** The pane's one line when no task is open (Batch 9, item 1): what to do next, in one short line. */
export const NOTHING_OPEN = "Select a task to see its details.";

/** Where the window starts: the Tasks tab, on Mine (spec, T13). The lists may restore where the person left it. */
export const FIRST_REQUEST: ViewRequest = { tab: "tasks", whose: "mine", showDeferred: false };

/** What draws each part. The lists and editing give theirs to createShell (see app.ts). */
export interface Drawers {
  tabs(shell: Shell): void;
  view(shell: Shell): void;
  facts(shell: Shell): void;
  fields(shell: Shell): void;
  start(shell: Shell): void;
  trail(shell: Shell): void;
  /** A waiting reminder, opened (Batch 34). */
  reminder(shell: Shell): void;
  /** A decision, opened (Batch 36). */
  decision(shell: Shell): void;
  /** Fit the list and the pane to what was just drawn (divider.ts). */
  layout(shell: Shell): void;
}

/**
 * How long a change waits on the main process before the notice says why
 * (Batch 10, F-37). Another program, such as an agent, may be writing to the
 * tasks file: the main process waits its turn without freezing the window
 * (src/main/turn.ts), and the window says so after about a second.
 */
export const WAIT_SAID_MS = 1_000;

/** What the window's changes tell the notice. */
interface Telling {
  say(text: string, how?: NoticeKind): void;
  /** A change has waited a second for the tasks file (true), or its wait is over (false). */
  waiting(on: boolean): void;
  /** A change worked: a failure still showing is old news (review R-7). */
  worked(): void;
  /** The window is making a change of its own (a change, Review's buttons, Start). */
  mine(): void;
}

/**
 * The window's api, with its changes saying when they wait for the tasks
 * file, until the answer takes its place: the wait is over (if nothing else
 * says so), or it ran out.
 */
function patient(api: WindowApi, tell: Telling): WindowApi {
  const waits =
    <A extends unknown[], R extends { ok: true } | { ok: false; message: string }>(call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      tell.mine();
      let waited = false;
      const timer = setTimeout(() => {
        waited = true;
        tell.waiting(true);
      }, WAIT_SAID_MS);
      try {
        const result = await call(...args);
        if (result.ok) tell.worked();
        // What called it says more, if it has more to say (Marked done, or why it was refused).
        if (waited) {
          if (result.ok) tell.say(FILE_FREE_AGAIN);
          else tell.say(result.message, "failed");
        }
        return result;
      } finally {
        clearTimeout(timer);
        if (waited) tell.waiting(false);
      }
    };
  const start: WindowApi["start"] = (id, agent) => {
    tell.mine();
    return api.start(id, agent);
  };
  return { ...api, change: waits((change) => api.change(change)), review: waits((action) => api.review(action)), decide: waits((action) => api.decide(action)), start };
}

/** Which list a request shows, as far as a notice cares: a tab, or a search. */
const listOf = (request: ViewRequest) => ("search" in request ? "search" : request.tab);

/** Whether the task is in the list the view shows. */
const inView = (view: View, id: TaskId) => view.groups.some((group) => group.rows.some((row) => row.id === id));

/** Whether a waiting reminder is in the list the view shows (Batch 34). */
const reminderInView = (view: View, id: number) => view.groups.some((group) => group.reminders?.some((r) => r.id === id) === true);

export function createShell(windowApi: WindowApi, drawers: Drawers): Shell {
  /** Changes waiting for the tasks file that have said so. */
  let waits = 0;
  /**
   * Counted, for state.outside (A-1): the times the store said it changed
   * (never for the window's own changes: src/main/ipc.ts), and the window's
   * own changes begun. Each fetch keeps both as they were when it set out; a
   * drawn fetch is held against the one drawn before it.
   */
  const counts = { outside: 0, own: 0 };
  let drawnCounts = { ...counts };
  windowApi.onChanged(() => void counts.outside++);
  const kind = () => (parts.notice.hasChildNodes() ? (parts.notice.dataset.how as NoticeKind) : null);
  const api = patient(windowApi, {
    say: (text, how) => shell.say(text, how),
    waiting(on) {
      waits += on ? 1 : -1;
      if (on) shell.say(WAITING_FOR_FILE, "waiting");
      else if (waits === 0 && kind() === "waiting") clearNotice();
    },
    worked() {
      if (kind() === "failed") clearNotice();
    },
    mine() {
      counts.own++;
    },
  });
  const parts: Parts = {
    tabs: part("tabs"),
    tools: part("tools"),
    view: part("view"),
    detail: part("detail"),
    fields: part("detail-fields"),
    facts: part("detail-facts"),
    start: part("detail-start"),
    trail: part("detail-trail"),
    reminder: part("detail-reminder"),
    decision: part("detail-decision"),
    notice: part("notice"),
  };
  part("detail-none").replaceChildren(Object.assign(document.createElement("p"), { className: "detail-none-words", textContent: NOTHING_OPEN }));
  const state: ShellState = { request: FIRST_REQUEST, view: null, selected: null, detail: null, reminder: null, decision: null, decisionDetail: null, outside: false };
  // Answers can arrive out of order; only the latest fetch is drawn.
  let fetches = 0;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * What a notice that worked was said beside: the task open then (or none)
   * and the list. Once another task is open, or none, or another tab or a
   * search shows, it is no longer true there, and it goes (Batch 25, F-10).
   * Null for one said with Undo (R-5).
   */
  let saidBeside: { selected: TaskId | null; reminder: number | null; decision: DecisionId | null; list: string } | null = null;

  // Room at the list's end (style.css), so its last rows can be scrolled
  // clear of the notice (R-7): always enough for a notice of one line, so
  // the list doesn't jump as one comes and goes, and while a taller one
  // shows, as tall as it and the gap under it. Set on the list's parent, so
  // the details have it too where the notice sits over them (Batch 13, item 3).
  const room = () => {
    const tall = parts.notice.hasChildNodes() ? Math.ceil(parts.notice.getBoundingClientRect().height) + NOTICE_GAP : 0;
    const body = parts.view.parentElement!;
    if (tall > ONE_LINE_ROOM) body.style.setProperty("--notice-room", `${tall}px`);
    else body.style.removeProperty("--notice-room");
  };
  new ResizeObserver(room).observe(parts.notice);

  // The Tasks tab's bar stays over the rows as they scroll (lists.css). The
  // list keeps the bar's height clear at its top when the keys move to a row
  // (--bar-room, style.css), so they never land on a row hidden under it, on
  // one line or two; and once rows are under the bar, it has an edge
  // (data-scrolled, lists.css), as Corillo's panels do (Batch 27, B-20). The
  // bar is drawn anew with the list, so the one measured follows it.
  const view = parts.view;
  const barRoom = new ResizeObserver(([seen]) => {
    const tall = `${Math.ceil(seen!.borderBoxSize[0]!.blockSize)}px`;
    if (view.style.getPropertyValue("--bar-room") !== tall) view.style.setProperty("--bar-room", tall);
  });
  new MutationObserver(() => {
    barRoom.disconnect();
    const bar = view.querySelector(":scope > .view-bar");
    if (bar) barRoom.observe(bar);
    else view.style.removeProperty("--bar-room");
  }).observe(view, { childList: true });
  view.addEventListener(
    "scroll",
    () => {
      const under = view.scrollTop > 0;
      if (view.hasAttribute("data-scrolled") !== under) view.toggleAttribute("data-scrolled", under);
    },
    { passive: true },
  );

  // Pointing at the notice, or the keys on its button, keeps it up until they
  // leave (Batch 12, item 3). The notice lets clicks through to what is under
  // it, so it never sees the pointer itself: where the pointer is, is
  // followed over the whole window and held against the notice's box.
  let pointer: { x: number; y: number } | null = null;
  const pointedAt = () => {
    if (pointer === null || !parts.notice.hasChildNodes()) return false;
    const r = parts.notice.getBoundingClientRect();
    return pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom;
  };
  const keysOnNotice = () => parts.notice.contains(document.activeElement);
  let held = false;
  /** A notice that worked goes NOTICE_MS after it is said, or after the pointer and the keys leave it. */
  const arm = () => {
    clearTimeout(noticeTimer);
    held = pointedAt() || keysOnNotice();
    if (!held && kind() === "worked") noticeTimer = setTimeout(clearNotice, NOTICE_MS);
  };
  /** The pointer or the keys came or went: held, the notice stays; let go, it starts to go. */
  const holdOrLetGo = (now: boolean) => {
    if (now === held) return;
    held = now;
    if (now) clearTimeout(noticeTimer);
    else arm();
  };
  document.addEventListener(
    "pointermove",
    (event) => {
      pointer = { x: event.clientX, y: event.clientY };
      holdOrLetGo(pointedAt() || keysOnNotice());
    },
    { passive: true },
  );
  document.documentElement.addEventListener("pointerleave", () => {
    pointer = null;
    holdOrLetGo(keysOnNotice());
  });

  // Where the keys were before they came to the notice's button: when the
  // button goes (pressed, or the notice replaced), they go back there, so
  // they are never lost (Batch 11, G-4).
  let keysFrom: { el: HTMLElement; key: string | null } | null = null;
  parts.notice.addEventListener("focusin", (event) => {
    const from = event.relatedTarget;
    if (!(from instanceof Node && parts.notice.contains(from))) {
      keysFrom = from instanceof HTMLElement && from !== document.body ? { el: from, key: from.closest<HTMLElement>("[data-focus-key]")?.dataset.focusKey ?? null } : null;
    }
    holdOrLetGo(true);
  });
  parts.notice.addEventListener("focusout", (event) => {
    const to = event.relatedTarget;
    if (!(to instanceof Node && parts.notice.contains(to))) holdOrLetGo(pointedAt());
  });
  /** Change what the notice holds; if that took away what had the keys, they go back where they came from. */
  const reworded = (change: () => void) => {
    const had = keysOnNotice();
    change();
    if (!had || keysOnNotice()) return;
    const from = keysFrom;
    keysFrom = null;
    if (from === null) return;
    const back = from.el.isConnected ? from.el : from.key === null ? null : document.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(from.key)}"]`);
    landOn(back ?? parts.view);
  };

  const clearNotice = () => {
    clearTimeout(noticeTimer);
    saidBeside = null;
    reworded(() => {
      parts.notice.replaceChildren();
      delete parts.notice.dataset.how;
    });
    held = false;
    room();
  };

  /**
   * Undo on a notice: Command-Z's own path (edits.ts). Its word is drawn from
   * data-label (style.css), and isn't text in the notice, as the close
   * button's cross isn't: what the notice says stays its words alone.
   * VoiceOver is given the word drawn as its name ("Undo", as on the screen),
   * and the notice's words as what it is about.
   */
  const undoButton = (undo: Undo) => {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "notice-undo" });
    button.dataset.label = UNDO_LABEL;
    button.setAttribute("aria-describedby", NOTICE_WORDS_ID);
    button.addEventListener("click", () => undo());
    return button;
  };

  const draw = () => {
    if (state.view) {
      drawers.tabs(shell);
      drawers.view(shell);
    }
    parts.detail.hidden = state.detail === null && state.reminder === null && state.decision === null;
    drawers.start(shell);
    drawers.facts(shell);
    drawers.fields(shell);
    drawers.trail(shell);
    drawers.reminder(shell);
    drawers.decision(shell);
    drawers.layout(shell);
  };

  /**
   * Fetch and draw. After the person changes what the list shows (another tab, the
   * switch, a search), a task that isn't in the new list closes: the pane
   * never holds a task from another tab (Batch 9, item 9).
   */
  let newList = false;
  const fetchAndDraw = async () => {
    const mine = ++fetches;
    const asked = { ...counts };
    const afresh = newList;
    const onDecisions = "tab" in state.request && state.request.tab === "decisions";
    const [view, detail, decision] = await Promise.all([
      api.view(state.request),
      state.selected === null ? null : api.detail(state.selected),
      state.decision === null || !onDecisions ? null : api.decision(state.decision),
    ]);
    if (mine !== fetches) return;
    state.outside = !afresh && asked.outside > drawnCounts.outside && asked.own === drawnCounts.own;
    drawnCounts = asked;
    // A task an agent handed back first in its group (Batch 25, F-1).
    state.view = handedBackFirst(view);
    state.detail = newList && state.selected !== null && !inView(view, state.selected) ? null : detail;
    newList = false;
    if (state.detail === null) state.selected = null;
    // A reminder approved, dismissed or taken back by its session, or another list shown: it closes.
    if (state.reminder !== null && !reminderInView(view, state.reminder)) state.reminder = null;
    // A decision stays open while it is there, answered or closed too, but only on the Decisions tab (Batch 36).
    state.decisionDetail = decision;
    if (decision === null) state.decision = null;
    if (saidBeside !== null && kind() === "worked" && (saidBeside.selected !== state.selected || saidBeside.reminder !== state.reminder || saidBeside.decision !== state.decision || saidBeside.list !== listOf(state.request))) clearNotice();
    draw();
  };

  const shell: Shell = {
    api,
    parts,
    state,
    async show(request) {
      state.request = request;
      newList = true;
      await fetchAndDraw();
    },
    async select(id) {
      state.selected = id;
      if (id !== null) {
        state.reminder = null;
        state.decision = null;
      }
      await shell.reload();
    },
    async openReminder(id) {
      state.reminder = id;
      if (id !== null) {
        state.selected = null;
        state.detail = null;
        state.decision = null;
      }
      await shell.reload();
    },
    async openDecision(id) {
      state.decision = id;
      if (id !== null) {
        state.selected = null;
        state.detail = null;
        state.reminder = null;
      }
      await shell.reload();
    },
    async change(change) {
      const result = await api.change(change);
      if (!result.ok) shell.say(result.message, "failed");
      await shell.reload();
      return result;
    },
    say(text, how = "worked", undo) {
      clearTimeout(noticeTimer);
      // Asked every time, so what editing offered for its change is never given to a later notice.
      const offered = shell.undoFor?.() ?? null;
      const offer = how === "worked" ? (undo === undefined ? offered : undo) : null;
      const notice = parts.notice;
      const words = Object.assign(document.createElement("span"), { id: NOTICE_WORDS_ID, className: "notice-words", textContent: text });
      reworded(() => {
        notice.dataset.how = how;
        notice.replaceChildren(Object.assign(document.createElement("span"), { className: "notice-dot" }), words);
        if (how === "failed") {
          const close = Object.assign(document.createElement("button"), { type: "button", className: "notice-close", title: "Close" });
          close.setAttribute("aria-label", "Close");
          // The tooltip only repeats the name: VoiceOver reads it once (Batch 11, G-6).
          close.setAttribute("aria-description", "");
          close.append(cross());
          close.addEventListener("click", clearNotice);
          notice.append(close);
        } else if (offer !== null) {
          notice.append(undoButton(offer));
        }
      });
      // Said with Undo, it keeps its few seconds wherever the person goes, as before (the reviewer's R-5).
      saidBeside = how === "worked" && offer === null ? { selected: state.selected, reminder: state.reminder, decision: state.decision, list: listOf(state.request) } : null;
      arm();
      room();
    },
    undoFor: null,
    dropUndo() {
      const button = parts.notice.querySelector(".notice-undo");
      if (button) reworded(() => button.remove());
    },
    async reload() {
      await fetchAndDraw();
    },
  };
  return shell;
}
