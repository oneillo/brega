// The words on the help page, and its one diagram. Every line here was
// checked against the code that does it (the Log of Batch 4 says which).
// Change the app and change this page with it: tests/help-page.test.ts ties
// the paths and names on it to the code.
//
// This is the app's own fixed text, never anything a task holds, so it is
// written as HTML. The name comes from src/name.ts, never typed here.
//
// It is shown in Help's own window (src/main/help.ts): scripts/build.mjs puts
// HELP_TITLE and HELP_BODY into help.html when the app is built, so the page
// runs no script. A new section is an <h2> and its lines in HELP_BODY.
import { APP_ID, APP_NAME, COMMAND, CONNECTOR } from "../../name.ts";
import { LIMITS } from "../../store/inputs.ts";
import { REASON_WORDS, REMINDER_WINDOW_MINUTES } from "../../store/types.ts";
import { REMINDERS_WORDS, SCHEDULER_WORDS } from "../../window/settings.ts";
import type { KeyCommand } from "../../window/contract.ts";
import { ALL_KEYS, keyWords, QUICK_ADD_KEYS } from "../keys/table.ts";

/** The page's heading, as the Help menu names it. */
export const HELP_TITLE = `${APP_NAME} Help`;

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const name = escape(APP_NAME);
const command = escape(COMMAND);
const connector = escape(CONNECTOR);
/** The data folder, as a person types it (src/store/index.ts, dataFolder). */
const folder = `~/Library/Application Support/${escape(APP_ID)}`;
/** The two Reminders rows and the pick that asks macOS, in Settings' own words (src/window/settings.ts). */
const personal = escape(REMINDERS_WORDS.rows.personal);
const shared = escape(REMINDERS_WORDS.rows.shared);
const chooseList = escape(REMINDERS_WORDS.chooseList);
/** Setup inside the installed app (src/install/places.ts, appParts). */
const setup = `/Applications/${name}.app/Contents/Resources/app/bin/setup`;
/** The nine reasons a decision may be the person's call, as the window shows them (src/store/types.ts, REASON_WORDS). */
const reasonList = Object.values(REASON_WORDS).map((r) => escape(r.shown));
const reasons = `${reasonList.slice(0, -1).join(", ")}, or ${reasonList.at(-1)}`;
/** The three reasons only the window answers (src/store/answer-session.ts, WINDOW_ONLY_REASONS), by the names the window shows (B40-8). */
export const WINDOW_ONLY_SHOWN = (["deletes_data", "loosens_guard", "account_access"] as const).map((r) => REASON_WORDS[r].shown);
const windowOnly = WINDOW_ONLY_SHOWN.map((r) => `<strong>${escape(r)}</strong>`);

/** A key from the window's table of keys (src/renderer/keys/table.ts), in words, as a <kbd>. */
const key = (command: KeyCommand) => `<kbd>${escape(keyWords(ALL_KEYS.find((k) => k.command === command)!.accelerator))}</kbd>`;
const kbd = (words: string) => `<kbd>${escape(words)}</kbd>`;
/** "A", "A and B", "A, B and C". */
const inWords = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
/**
 * The tabs' keys and names, from the table, in the tabs' order (Batch 36:
 * Decisions between Review and Done), so the row says what the keys do.
 */
const TAB_COMMANDS: readonly KeyCommand[] = ["show-tasks", "show-review", "show-decisions", "show-done"];
const tabKeys = TAB_COMMANDS.flatMap((c) => ALL_KEYS.filter((k) => k.command === c));

/**
 * Every key, in short lists (Batch 9, item 11). The keys with Command come
 * from the table the menus and the window use, so they can't drift.
 *
 * Since Batch 12 (item 4) each list is a table of two columns, as Corillo's
 * Help has: the key on the left, what it does on the right (help.css). Each
 * row reads on as one sentence ("Return opens the task"), so it stays a
 * list, for VoiceOver too. Since Batch 27 (S-15) the groups have subheadings
 * that say what their keys act on, so Left Arrow reads clearly on a row, on a
 * tab and on the divider; each list is named by its subheading.
 */
const row = (keys: string, does: string) => `  <li><span class="help-key">${keys}</span> <span>${does}</span></li>`;
const group = (id: string, heading: string, rows: string[]) => `<h3 id="${id}">${heading}</h3>
<ul class="help-keys" aria-labelledby="${id}">
${rows.join("\n")}
</ul>`;

const KEYS = () => `
${part("help-keys")}
<p>Most keys are in a menu (View, Task, Edit or File), or have a twin there with Command, such as ${key("defer-tomorrow")} for ${kbd("T")}. Keys that change a task do nothing while you type in a box: ${kbd("Escape")} leaves the box. Keys act on the open task or the one you are on, never on one waiting for your OK: a notice says so.</p>
${group("help-keys-list", "The list", [
  row(`${kbd("Down Arrow")} and ${kbd("Up Arrow")}`, `move through the list, stopping on a closed group or "5 more": ${kbd("Return")} opens it. An open task follows.`),
  row(kbd("Return"), "opens the task, and again goes into its details."),
  row(kbd("Escape"), "closes it, then leaves a search; in a box of its details, it first goes back to the task's row."),
  row(kbd("Space"), "ticks its box."),
  row(kbd("Left Arrow"), "goes to the group's name."),
  row(`In Search, ${kbd("Down Arrow")}`, "goes to the first result."),
])}
${group("help-keys-tab", "A tab", [row(`${kbd("Left Arrow")} and ${kbd("Right Arrow")}`, "move between the tabs.")])}
${group("help-keys-task", "A task", [
  row(`With a task open, ${key("start")}`, "starts the agent its Start button names."),
  row(key("mark-done"), "marks it done."),
  row(key("drop"), "drops it."),
  row(key("looks-good"), "presses Looks good."),
  row(key("reopen"), "presses Reopen."),
  row(kbd("T"), "defers it until tomorrow."),
  row(kbd("W"), "defers it a week."),
  row(kbd("D"), `puts you in Defer until, where ${kbd("Return")} saves the day and takes you back.`),
])}
${group("help-keys-anywhere", "Anywhere", [
  row(inWords(tabKeys.map((k) => key(k.command))), `go to ${inWords(tabKeys.map((k) => escape(k.label)))}.`),
  row(`${key("show-mine")}, ${key("show-agents")} and ${key("show-all")}`, "show Mine, Agents and All."),
  row(key("show-deferred"), "shows or hides deferred tasks."),
  row(kbd("Command-Z"), "undoes your last change."),
  row(kbd("Command-N"), "adds a task."),
  row(kbd("Command-F"), "searches."),
  row(kbd("Command-W"), "closes the window, or Help."),
])}
${group("help-keys-divider", "The divider", [row(`${kbd("Left Arrow")} and ${kbd("Right Arrow")}`, "make the list narrower or wider.")])}
`;

/**
 * How the pieces fit: who uses what, and all of it on one file. Drawn in the
 * window's own colours (help.css), so it follows light and dark.
 */
const DIAGRAM = `
<figure class="help-diagram">
  <svg viewBox="0 0 600 196" role="img">
    <title>You use ${name}'s window, Claude Code sessions use the ${connector} connector, and a scheduler or Terminal uses the ${command} command. All three use the same database file.</title>
    <defs>
      <marker id="help-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
        <path class="help-diagram-head" d="M0 0 L8 4 L0 8 z"/>
      </marker>
    </defs>
    <text class="help-diagram-who" x="100" y="14" text-anchor="middle">You</text>
    <text class="help-diagram-who" x="300" y="14" text-anchor="middle">Claude Code sessions</text>
    <text class="help-diagram-who" x="500" y="14" text-anchor="middle">A scheduler, or Terminal</text>
    <line class="help-diagram-line" x1="100" y1="22" x2="100" y2="46" marker-end="url(#help-arrow)"/>
    <line class="help-diagram-line" x1="300" y1="22" x2="300" y2="46" marker-end="url(#help-arrow)"/>
    <line class="help-diagram-line" x1="500" y1="22" x2="500" y2="46" marker-end="url(#help-arrow)"/>
    <rect class="help-diagram-box" x="10" y="48" width="180" height="50" rx="8"/>
    <rect class="help-diagram-box" x="210" y="48" width="180" height="50" rx="8"/>
    <rect class="help-diagram-box" x="410" y="48" width="180" height="50" rx="8"/>
    <text class="help-diagram-name" x="100" y="70" text-anchor="middle">${name}'s window</text>
    <text class="help-diagram-note" x="100" y="87" text-anchor="middle">the only place to approve</text>
    <text class="help-diagram-name" x="300" y="70" text-anchor="middle">The ${connector} connector</text>
    <text class="help-diagram-note" x="300" y="87" text-anchor="middle">one in each session</text>
    <text class="help-diagram-name" x="500" y="70" text-anchor="middle">The ${command} command</text>
    <text class="help-diagram-note" x="500" y="87" text-anchor="middle">hand-offs and doctor</text>
    <line class="help-diagram-line" x1="100" y1="100" x2="100" y2="134" marker-end="url(#help-arrow)"/>
    <line class="help-diagram-line" x1="300" y1="100" x2="300" y2="134" marker-end="url(#help-arrow)"/>
    <line class="help-diagram-line" x1="500" y1="100" x2="500" y2="134" marker-end="url(#help-arrow)"/>
    <rect class="help-diagram-store" x="10" y="136" width="580" height="54" rx="8"/>
    <text class="help-diagram-name" x="300" y="159" text-anchor="middle">One database file</text>
    <text class="help-diagram-note" x="300" y="177" text-anchor="middle">tasks.db, with a copy each day</text>
  </svg>
</figure>`;

/**
 * The parts of the page, in order: each a heading with an id, and a line in
 * the contents at the top that jumps to it (Batch 10, F-31). Plain in-page
 * links: the page still runs no script. Daily use comes first, setting up last.
 */
const PARTS = [
  ["help-lists", "Your lists"],
  ["help-working", "Working with tasks"],
  ["help-details", "A task's details"],
  ["help-agents", "Agents"],
  ["help-waiting", "Waiting for your OK"],
  ["help-decisions", "Decisions"],
  ["help-reminders", "Apple Reminders"],
  ["help-links", "Links in notes"],
  ["help-keys", "Keys"],
  ["help-repeat", "Repeating tasks"],
  ["help-file", "Where your tasks are"],
  ["help-new-mac", "On a new Mac"],
  ["help-wrong", "When something is wrong"],
] as const;

type PartId = (typeof PARTS)[number][0];

/**
 * A part's heading, named as the contents name it. A contents link puts the
 * keys on it (tabindex -1: reached by the link, not by Tab), so VoiceOver
 * reads where the person is and Tab goes on from there (Batch 11, G-12).
 */
const part = (id: PartId) => `<h2 id="${id}" tabindex="-1">${escape(PARTS.find(([p]) => p === id)![1])}</h2>`;

const CONTENTS = `
<nav class="help-contents" aria-label="Contents">
<ul>
${PARTS.map(([id, title]) => `  <li><a href="#${id}">${escape(title)}</a></li>`).join("\n")}
</ul>
</nav>`;

/** The page under its bar: contents, then one short read, top to bottom. */
export const HELP_BODY = `
<h1 id="help-title">${escape(HELP_TITLE)}</h1>
<p class="help-lead">${name} holds your tasks and nothing else: no alerts, times of day, phone app, sync, projects or tags. Agents, from Claude Code, are optional: they use the <code>${connector}</code> connector.</p>
${CONTENTS}

${part("help-lists")}
<p>Four tabs: <strong>Tasks</strong> is what is left to do, <strong>Review</strong> what agents put before you, <strong>Decisions</strong> the calls they need from you, and <strong>Done</strong> a logbook by day.</p>
<ul>
  <li>Tasks are grouped by time: Past due, Today, Tomorrow, Upcoming and No date. An open group shows seven tasks, then a line such as "5 more".</li>
  <li>The window opens on <strong>Mine</strong>, the tasks that depend on you, until you choose another. <strong>Agents</strong> is those with an agent under <strong>Who</strong>, and <strong>All</strong> both.</li>
  <li>A task an agent added says <strong>New</strong> until you open it.</li>
  <li><strong>View &gt; Appearance</strong> shows the window light, dark, or matching the Mac.</li>
</ul>

${part("help-working")}
<ul>
  <li><strong>Add</strong> one in the box at the top, or with ${keyWords(QUICK_ADD_KEYS)} from any app. A day at the end, as in "Call the plumber fri", becomes its due day.</li>
  <li>Tick a task's box to mark it done. Drag it up or down, or onto another group to change its day.</li>
  <li>Click a task, or press Return on it, to see and change its details. Each part is saved when you leave it, press Return or press Escape. Only the title is ever needed.</li>
</ul>

${part("help-details")}
<p>At the top: <strong>Start</strong>, <strong>Mark done</strong>, and <strong>Drop</strong>, which moves it to Done: you can bring it back.</p>
<ul>
  <li><strong>Defer until</strong> hides the task until that day; <strong>Due</strong> is its deadline. Type a day: fri, next tue, in 3 days, nov 20, 20 nov or 12/1. Deferred past its due day, a task comes back past due.</li>
  <li><strong>Who</strong> has the task: you or an agent. Choosing an agent moves it under Agents and starts nothing.</li>
  <li><strong>Suggested agent</strong> is the Claude Code agent that fits the task.</li>
  <li>Start offers the agent under <strong>Who</strong>, then the <strong>Suggested agent</strong>, then one that stopped before finishing. Until you pick one, it may guess from the words.</li>
  <li>The <strong>trail</strong> lists every change: who made it and when. Nobody can change or remove a line on it.</li>
</ul>

${part("help-agents")}
<ul>
  <li><strong>Start</strong> opens the agent it names in a new tab of Rex, a terminal app, with Remote Control on for your phone, and moves the task under Agents. An agent this Mac lacks is marked "isn't an agent on this Mac", and Start is greyed.</li>
  <li>If an agent or a script wrote a task, even at your asking, or a run nobody watched changed it, its words may be someone else's. So Start's session gets no web, Chrome, claude.ai, messages to your other sessions, or connectors (to mail, Corillo and the like) but the tasks one. When it needs them, open Claude Code in Rex yourself and ask for the task.</li>
  <li><strong>Settings</strong> (Command-comma) sets where sessions work: your home folder, or a folder in it, which hand-offs need.</li>
  <li>While an agent works on a task, its row and its details say so. <strong>Show in Rex</strong> brings that agent's tab forward.</li>
  <li>A <strong>hand-off</strong>, a task given to an agent for later, starts on its day (at most 10 a day, none while usage is high or can't be read) once a scheduler runs <code>${command} start-handoffs</code> every 30 minutes. ${name} does, once you turn on <strong>${SCHEDULER_WORDS.label}</strong> in Settings.</li>
  <li>To stop a running hand-off, set <strong>Who</strong> to You (or mark it done or drop it), then close its Rex tab. Closing the tab alone means it is tried once more.</li>
  <li>Your own Claude Code settings still count for a hand-off: a command you let run outside the sandbox, a socket or site you let it reach, or anything you allow without asking is open to it.</li>
  <li>When an agent hands a task back, or stops before it is done, the top of the task's details says so and why. <strong>Handed back</strong> also shows on its row.</li>
  <li>What agents finish or drop waits in Review under <strong>Finished by agents</strong>, with what they did. <strong>Looks good</strong> clears one, <strong>Clear all</strong> clears them all (Command-Z brings them back), and <strong>Reopen</strong> puts one back on your list. It leaves after 14 days.</li>
</ul>

${part("help-waiting")}
<p>Tasks added by a run nobody watched, such as a hand-off, wait in Review under <strong>Waiting for your OK</strong>: something it read could have asked for them. Until you approve one, agents can only read it, and none can be started on it.</p>
<ul>
  <li>Only you can <strong>Approve</strong> one, under its notes, and it can't be undone. Start's session on it still has no web or connectors.</li>
  <li><strong>Dismiss</strong>, on its row, drops it into Done. Command-Z undoes it, and Bring back in Done returns it, still waiting.</li>
</ul>

${part("help-decisions")}
<p>The <strong>Decisions</strong> tab, with a count, is where agents ask for the calls only you can make. A decision isn't a task: tasks still have no projects.</p>
<ul>
  <li>An agent asks only for one of nine reasons: ${reasons}. Every other call is its own to make and write down, with the other option.</li>
  <li>Each has the question, why it's your call, what waits, two or three options, the agent's pick, and a short name for what it is for: its heading on the tab.</li>
  <li><strong>OK, go with this</strong> takes the pick, <strong>Choose this</strong> another option, and <strong>Send thoughts only</strong> none. Words in the box go with any of them. Undo is on the notice, and <strong>Change my answer</strong> stays until an agent reads it.</li>
  <li>An answer starts and approves nothing. A task the decision names gets its ID and your words on its trail.</li>
  <li>Away from the Mac, a session you opened records your answer, marked <strong>through a session</strong>. Not the asking session (resumed ones are new), one ${name} started, a relay's or the <code>${command}</code> command. Never for ${windowOnly.slice(0, -1).join(", ")} or ${windowOnly.at(-1)}. A shell can get round a relay's mark. (A relay: a script running sessions one after another, unwatched.)</li>
  <li><strong>Closed this week</strong> lists answered and withdrawn ones, who closed them and why, for ${LIMITS.decisionClosedDays} days. One its agent hasn't confirmed in ${LIMITS.decisionStaleDays} days says <strong>Not confirmed</strong>.</li>
  <li>At most ${LIMITS.decisionsPerSession} open from a session, ${LIMITS.decisionsPerName} per name, ${LIMITS.decisionsInAll} in all, ${LIMITS.decisionsPerHandoff} from a hand-off.</li>
</ul>

${part("help-reminders")}
<p>${name} itself alerts nothing. An agent may put an item in Apple's Reminders when it needs an alert at a time of day, or someone you share a list with should see it. ${name} is the default: one place per item, never both.</p>
<ul>
  <li>In <strong>Settings</strong>, ${personal} and ${shared} each pick one of your lists, or make one. Both start as None. Share the shared list in Reminders: ${name} shares nothing.</li>
  <li>macOS asks for access when you first pick <strong>${chooseList}</strong> or make a list. Turn it off in System Settings &gt; Privacy &amp; Security &gt; Reminders.</li>
  <li>Agents can add a reminder to either list, read the open ones in those two, and change or delete one they added, from the same session, within ${REMINDER_WINDOW_MINUTES} minutes. At most ${LIMITS.remindersPerSession} a session. There is no ${command} command for reminders.</li>
  <li>From a run nobody watched, a reminder waits under <strong>Waiting for your OK</strong>. Approve sends it, and can't be undone. A session started with <code>TASKS_NOBODY_WATCHING=1</code> (as a relay or scheduled run may be) can't write to Reminders.</li>
  <li>Once sent, only you and the people you share the list with change it, in Reminders. ${name} keeps no copy.</li>
  <li>A list shown as gone (a full iCloud sync can change a list's ID): pick it again in Settings. If macOS asks again after a new ${name} build, <code>${command} doctor</code> and Settings say so: pick ${chooseList} again.</li>
</ul>

${part("help-links")}
<p>A web address in a task's notes, starting with https:// or http://, is a link, as is a file's full path, starting with / or ~/. A file opens in its usual app, and a Markdown file opens in Corillo, a Markdown editor, if installed.</p>
<ul>
  <li>To change the notes, click them anywhere but on a link, or press Return on them.</li>
  <li>A link on a line of its own also gets a button at the top of the task, with where it goes beside it.</li>
  <li>A link shows the whole address or path it opens. Nothing opens until you click it, and no agent can open one. Return on a link opens it too.</li>
  <li>Only documents open, never an app, a script, an installer, a folder or a shortcut to another file.</li>
  <li>A task waiting for your OK has its links off until you approve it. So does one a run nobody watched changed, until you edit it.</li>
</ul>

${KEYS()}
${part("help-repeat")}
<p>Repeat brings a task back every day, week, month or year, or every few (every 2 weeks).</p>
<p>Finish one and the next appears on the next day the rule gives after its due day, or after today if it was finished late. A task on the 31st falls on a shorter month's last day, and is back on the 31st the month after. Undo the finish and the next one is taken back too, unless it was changed since. Dropping a repeating task ends it.</p>

${part("help-file")}
<p>Everything is in one file, <code>${folder}/tasks.db</code>, so agents work while ${name} is closed.</p>
${DIAGRAM}
<p>${name} copies the file once a day and keeps the last 14, in <code>${folder}/copies</code>, named like <code>tasks-2026-11-12.db</code>. If one is missing, <code>${command} start-handoffs</code> makes it when it runs, so a day ${name} stays closed is copied too. An update that changes the file's layout first copies it there, as <code>tasks-before-update.db</code>.</p>

${part("help-new-mac")}
<ol>
  <li>Copy ${name} into Applications. For agents, install Claude Code and Rex first.</li>
  <li>In Terminal, run <code>${setup}</code>. It adds the <code>${command}</code> command and the connector.</li>
  <li>Run <code>${command} doctor</code>. It should end with "All in order."</li>
</ol>
<p>To remove ${name}, run the same setup with <code>--uninstall</code>: your tasks stay.</p>

${part("help-wrong")}
<p>Run <code>${command} doctor</code> first: it says how to fix what isn't in order.</p>
<p>To go back to a copy:</p>
<ol>
  <li>Quit ${name} (Command-Q) and every Claude Code session that used your tasks: each keeps the file open.</li>
  <li>In <code>${folder}</code>, move <code>tasks.db</code> to your Desktop, with <code>tasks.db-wal</code> and <code>tasks.db-shm</code>, if any.</li>
  <li>Copy the one you want from the <code>copies</code> folder into <code>${folder}</code>, naming it <code>tasks.db</code>.</li>
  <li>Open ${name}, then run <code>${command} doctor</code>.</li>
</ol>
`;
