# Brega

Brega is a small to-do app for the Mac that holds your tasks and nothing else. You add tasks, give them days and tick them off in its window. Everything is in one file on your Mac. There is no account and no sync, and nothing listens on the network.

**Agents are optional.** Without them, Brega is a plain to-do app, and everything in [Your first ten minutes](#your-first-ten-minutes) works. If you use [Claude Code](https://code.claude.com/docs), Anthropic's AI assistant that runs in Terminal, its sessions can also read, add and finish your tasks, one click on a task starts an agent on it, and an agent can hand a task to another agent to do later. [The words used here](#the-words-used-here) says what each of those means.

![Brega's window: the list on the left, grouped into Past due, Today and Tomorrow](docs/list.png)

## Your first ten minutes

1. **Install it.** Download it, drag it into Applications, and clear your Mac's one-time warning: [Install](#install), steps 2 to 4. Skip the other steps for now.
2. **Add a task.** In the box at the top of the window, type `Call the plumber today` and press Return. The "today" becomes its due day, and it lands under Today. A day such as "fri", "nov 20" or "20 nov" works the same, and puts the task in its group: Past due, Today, Tomorrow, Upcoming or No date. Click a closed group to open it.
3. **Tick it.** Click its box. It moves to the Done tab. Command-Z brings it back.
4. **Put one off.** Add another task, click it to open it, then press T. It is deferred: hidden from your list until tomorrow, when it comes back by itself. W puts it off a week, and D lets you type a day. **Show deferred**, above the list, shows the hidden ones.
5. **Add from anywhere.** In another app, press Control-Option-Space. Brega comes up with the box ready.
6. **Open Help.** Choose Help > Brega Help. It is short, and lists every key.

That is the whole app for daily use. The rest of this page is optional, in this order: the `tasks` command and Claude Code (Install, steps 5 and 6), then Start, which needs Rex, then hand-offs, which also need a scheduler.

## The words used here

Each is said again where it matters.

| Word | What it means |
|---|---|
| **Agent** | A Claude Code session working on your tasks: plain Claude, or one of your own agents. Claude Code lets you write agents (it calls them subagents): files in `~/.claude/agents`, each with a name, what it is for, and its instructions. You need none: Brega then uses plain Claude. |
| **Connector** | How a Claude Code session talks to Brega. It is an MCP server, the standard way Claude Code is given tools, named `tasks`. Setup adds it for you. |
| **Rex** | [A terminal app for the Mac](https://www.superlogical.com/rex) that holds Claude Code sessions in tabs. Brega opens agents' sessions in it. |
| **Start** | The button at the top of an open task. It opens a new Rex tab with an agent working on that task. |
| **Remote Control** | A Claude Code feature that lets you follow and answer a session from your phone or a browser. Start turns it on for each session. |
| **Hand-off** | A task given to an agent to start later, at a set time: "tomorrow at 8, have an agent draft the weekly summary". You ask an agent in a Claude Code session, and it makes the hand-off. A scheduler starts it when the time comes. |
| **Scheduler** | Something on your Mac that runs a command every so often. Brega has its own, one switch in Settings: see [Hand-offs](#hand-offs). |
| **A session nobody watches** | A session started with nobody at the keyboard: a hand-off, started by the scheduler. Brega trusts these less (see [Waiting for your OK](#waiting-for-your-ok)). Also called unattended. |
| **Work folder** | The one folder every agent's session works in. You choose it once, in Settings. Hand-offs need one. |
| **Defer** | Hide a task until a day. It comes back by itself. |
| **Who** | Whose a task is: you, or an agent. Tasks with no agent are under **Mine**, the rest under **Agents**. |
| **Suggested agent** | The agent that fits a task, which Start offers. You, or the agent that adds a task, can set it. |
| **Review** | The tab where agents put things in front of you: work they finished, and tasks they added that wait for your OK. Without agents it stays empty. |
| **Decision** | A question an agent asks you on the **Decisions** tab, because the call is yours to make. It is not a task. Without agents the tab stays empty. |
| **The trail** | The history at the bottom of a task: every change, who made it and when. Nothing on it can be changed or removed. |
| **New** | A mark on a task an agent added, until you open it. |

## What it needs

**A Mac with Apple silicon, on macOS 13 Ventura or later.** The download is made for Apple silicon only, and Brega has only been tried on such a Mac.

Everything else is optional. Each tool adds something:

| Tool | What it adds | Without it |
|---|---|---|
| [Claude Code](https://code.claude.com/docs) | Agents: the `tasks` connector in every session, and Start | Brega is a plain to-do app. Start is greyed and says it needs Claude Code. |
| [Rex](https://www.superlogical.com/rex) | Start opens the agent's session in a Rex tab. Hand-offs start there too. | Start is greyed and says it needs Rex. |
| A scheduler that runs `tasks start-handoffs` every 30 minutes: Brega's own, one switch in Settings, or another | Hand-offs start at their time. Skip it unless you want agents to start tasks later. See [Hand-offs](#hand-offs). | A handed-off task says nothing will start it. |

Hand-offs also need a [work folder](#the-work-folder), chosen once in Settings. Until you choose one, Start works in your home folder.

Hand-offs also need Claude Code signed in with your Claude plan: before it starts any, each run reads the plan's usage from Claude Code's `/usage`. If that can't be read (Claude Code is signed out, say), every due hand-off waits, and Settings and `tasks doctor` say so.

## Install

Steps 2 to 4 are all a plain to-do app needs. Steps 5 and 6 add the `tasks` command (your tasks from Terminal) and the connector for Claude Code: skip them if you don't want either, and run them any time later.

1. If you want agents, install Claude Code first: setup gives it the connector. If you install it later, run setup again.
2. From [the Releases page](https://github.com/oneillo/brega/releases), download `Brega-<version>-arm64.dmg`, where `<version>` is Brega's version number. Beside it, `SHA256SUMS.txt` holds its SHA-256 checksum, if you want to check the download.
3. Open the disk image: double-click it in your Downloads folder. Drag Brega onto the Applications folder beside it.
4. Open Brega from your Applications folder. Brega isn't checked by Apple, so the first time your Mac stops it with a warning: see [The first time you open it](#the-first-time-you-open-it).
5. In Terminal (in your Applications folder, under Utilities), run setup from the app:
   ```sh
   /Applications/Brega.app/Contents/Resources/app/bin/setup
   ```
   Setup links the `tasks` command into `~/.local/bin`, a folder for your own commands, and registers the connector with Claude Code. Each step is safe to repeat. Without Claude Code it does the rest, and says the connector wasn't registered. If Claude Code already has a connector named `tasks` that isn't Brega's, setup leaves it alone, registers none, and says so. To use Brega's, remove the other one with `claude mcp remove tasks` (add it back under another name if you still need it), then run setup again.
6. Run `tasks doctor`. It checks that everything is in place, and should end with "All in order." Without Claude Code it says the connector isn't in order, which is expected. If Terminal can't find `tasks`, run `~/.local/bin/tasks doctor`: it says that folder isn't on your PATH (the list of folders Terminal looks in for commands). To put it there in zsh, the Mac's own shell, run `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc` and open a new Terminal window.

Claude Code sessions started after setup have the connector. For agents to start handed-off tasks at their time, turn on "Start hand-offs at their time" in Brega's Settings (see [Hand-offs](#hand-offs)).

**A newer version.** Quit Brega with Command-Q, then download the new disk image and drag Brega onto Applications as before, replacing the old one. Your tasks stay as they are. If your Mac stops it again, follow the same steps for the first open.

**A new Mac.** The same steps: Claude Code first, then Brega. To bring your tasks from the old Mac, see [When something is wrong](#when-something-is-wrong).

### The first time you open it

Brega has only an ad hoc signature, not an Apple developer certificate, so Apple hasn't checked it. The first time you open it, your Mac shows a warning and doesn't open it. Close the warning, and don't move Brega to the Trash. Then follow the steps for your version of macOS (Apple menu > About This Mac shows it). You do this once: after that, Brega opens like any other app.

**On macOS 15 Sequoia and later:**

1. Choose Apple menu > System Settings, then click Privacy & Security in the sidebar.
2. Scroll down to Security. Beside the message about Brega, click Open. The button is there for about an hour after you tried to open Brega.
3. Click Open Anyway.
4. Enter your login password, then click OK.

**On macOS 13 Ventura and macOS 14 Sonoma:**

1. In the Finder, open your Applications folder. Don't use Launchpad for this.
2. Control-click Brega, then choose Open from the menu.
3. Click Open.

Or use System Settings instead: choose Apple menu > System Settings, click Privacy & Security in the sidebar, scroll down to Security, and click Open Anyway beside the message about Brega. The button is there for about an hour after you tried to open Brega.

These are Apple's steps, from [Open a Mac app from an unknown developer](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac), which has a version for each macOS. They let Brega open and leave the rest of your Mac's security settings as they were.

### Build it yourself

Instead of the download, you can build Brega from this code. Building needs [Node.js](https://nodejs.org) 24 or later, from any install (nodejs.org, Homebrew or a version manager), Apple's command line tools for the Reminders helper (install them with `xcode-select --install`), and an internet connection for `npm ci`. The app you build needs no Node: it runs on its own.

1. If you want agents, install Claude Code first.
2. Get the code: clone it with `git clone https://github.com/oneillo/brega.git`, or download it from [the repository's page](https://github.com/oneillo/brega). Then, in its folder, run:
   ```sh
   npm ci
   ./check
   node scripts/package.mjs
   ```
   `npm ci` installs what Brega is built with. The first `./check` also downloads Electron's own app, once. `./check` checks the types, builds Brega and runs every test. It takes a few minutes, and the tests open Brega's window hidden, so nothing shows. `node scripts/package.mjs` makes `release/Brega.app`.
3. Install it:
   ```sh
   release/Brega.app/Contents/Resources/app/bin/setup
   ```
   Setup puts Brega in Applications, then does what step 5 above says. For a newer version, build the new code the same way and run setup from the new `release/Brega.app`: it closes an open Brega, puts the new one in place and doesn't reopen it.
4. Run `tasks doctor`, as in step 6 above.

## Using Brega

![A task open beside the list: its actions, title, days, Who, notes and trail](docs/task-open.png)

- Four tabs: **Tasks** is what is left to do, **Review** is what agents have put in front of you, **Decisions** is the calls agents need you to make (both empty if you don't use agents), and **Done** is a logbook by day, dropped tasks included. Command-1 to Command-4 show them, in that order.
- Tasks are grouped by time only: Past due, Today, Tomorrow, Upcoming and No date. The list starts on **Mine**, the tasks with no agent under Who, and after that opens where you left the switch. **Agents** shows the tasks an agent has, and **All** both. The later groups stay closed until you click them, and an open group shows seven tasks, then a line such as "5 more".
- **Add** a task in the box at the top, or with Control-Option-Space from any app: a shortcut for the whole Mac, which can't be changed. If another app already uses it, Brega says so once. A day at the end becomes its due day: "Call the plumber fri", "Renew passports nov 20".
- Click a task to see and change it. Only the title is ever needed. **Defer until** hides it until a day: with a task open, T defers it to tomorrow, W a week, and D lets you type a day.
- **Links.** A web address or a file's full path in a task's notes is a link, and opens only when you click it: a web page in your browser, a document in its usual app, and a Markdown file in Corillo, a Markdown editor, if you have it.
- Tick its box to mark it done. Command-Z undoes your changes, up to 50 of them, and Command-F searches titles and notes.
- **Repeat** brings a task back every day, week, month or year, or every few of those. Finish one and the next appears on the next day the rule gives after its due day, or after today if it was finished late.
- A task an agent added shows **New** in the list until you open it, even after Brega restarts. A task waiting for your OK doesn't: it is in Review instead.
- **Settings** (Brega > Settings, or Command-comma) holds the [work folder](#the-work-folder), the switch that starts [hand-offs](#hand-offs) at their time, and your two [Reminders lists](#apple-reminders). You need the work folder for hand-offs, and for Start if you'd rather sessions didn't work in your whole home folder. **View > Appearance** sets light, dark, or matching the Mac.

Help > Brega Help has the rest, every key included. In Terminal, `tasks help` lists the rest of the `tasks` command, such as list, show, add, done, drop and restore.

### What Brega doesn't do

- **No alerts of its own.** Nothing in Brega pops up or makes a sound: a day only sorts the task in your list. For an alert at a time of day, an agent can put the item in [Apple Reminders](#apple-reminders).
- **No time of day.** A task has a due day and a defer day, nothing finer.
- **No phone app and no sync.** Everything stays in one file on this Mac.
- **No projects or tags.** Tasks are grouped by time only.

## Agents

Everything from here on needs Claude Code. An agent, here, is a Claude Code session working on your tasks.

### The connector

Setup registers a connector named `tasks` with Claude Code, for every session on your Mac (Claude Code calls this "user scope"). Start a session by running `claude` in Terminal, in any folder, and say "add a task: renew passports dec 1" or "what's due today?". The connector runs inside each session, on Brega's own program, and talks to it over stdio (the session's own input and output). It opens no port and no socket, and it works while Brega's window is closed.

```mermaid
flowchart TB
    You([You]) --> Window["Brega's window<br/>the only place to approve"]
    Sessions([Claude Code sessions]) --> Connector["The tasks connector<br/>one in each session"]
    Scheduler([A scheduler, or Terminal]) --> Command["The tasks command<br/>hand-offs and doctor"]
    Window --> File[("One database file: tasks.db<br/>with a copy each day")]
    Connector --> File
    Command --> File
    Window -->|Start| Rex["Rex: a tab per task"]
    Command -->|a hand-off is due| Rex
```

It has twenty tools: `list_tasks`, `read_task`, `add_task`, `change_task`, `start_work`, `add_trail_line`, `finish_task`, `drop_task`, `hand_off`, `hand_back`, `add_reminder`, `read_reminders`, `change_reminder`, `withdraw_reminder`, `ask_decision`, `list_decisions`, `read_decision`, `change_decision`, `close_decision` and `answer_decision`.

**Who is calling** comes from how the session was started, never from anything an agent passes: no tool takes a name. A session you started yourself works on your tasks as an agent. A session Brega started carries a token Brega made for it, and can read and change only its own task and the tasks it adds.

**What no agent can do:** delete a task (it can drop one, and you can bring it back), change or remove a line on a task's trail, change where a task came from, approve a task, answer a decision for you (a session you opened yourself only records the answer you give it in its chat), clear finished work from Review, reorder your list, or open a link.

What an agent finishes or drops waits in Review under **Finished by agents**, with what it did. **Looks good** clears one, and **Reopen** puts it back on your list.

### Start

![A task an agent is working on, with Show in Rex](docs/task-running.png)

**Start**, at the top of an open task, opens a new tab in Rex, in a Rex session named "Tasks", titled with the task. The agent there gets the task and works on it: it keeps the trail up to date, and marks the task done or hands it back to you with the reason.

- **Which agent.** The button names it. Usually that is the agent under Who, else the task's suggested agent, else plain Claude. (In full: the agent under Who, the suggested agent, one whose session stopped before the task was done, one whose description fits the task's words, then plain Claude.) The list beside the button picks another: your agents in `~/.claude/agents`, and plain Claude.
- **Remote Control** is on for each session, so you can follow it from your phone or a browser.
- **While it works,** the task says "In progress with" that agent, and **Show in Rex** brings its tab forward. Rex switches to that tab only while Rex's own Remote Control setting is on, in Rex's Settings. With it off, Rex comes forward on the tab you were in, and the task says which tab is its own.
- **Where it works:** in your [work folder](#the-work-folder), or your home folder until you choose one.
- **A task whose words may be someone else's.** A task's notes are written to be acted on, and an agent's may hold words from an email or a web page. So a session Start opens for a task an agent or a script wrote, or one a run nobody watched changed, has no web search, no web fetch and no Chrome. It can't message your other Claude Code sessions, set up cloud tasks on claude.ai or publish pages there. And it has no connectors but its own tasks connector: none of your claude.ai ones (such as mail or calendar), and none of the tools on this Mac that connect to your apps (such as Corillo). Its first message says so. Everything else is as usual: your permission mode, your settings, the agent, the shell and the file tools. The tasks you made in the window are yours and start without this, unless a run nobody watched changed one, or changed one before it in its repeat, since the next one gets its words. A task you asked an agent to add counts as the agent's: Brega can't tell your words from the rest of what the agent read. A task made at the command line counts as a script's, since scheduled checks add theirs there. Approving a task doesn't change which it is. Its shell still reaches the network: a command such as `curl` still goes out. When you want such a task worked on with the web or your connectors, open Claude Code in Rex yourself and ask it to work on the task by its ID (T-5, say).

Without Claude Code or Rex, Start is greyed and says what it needs. If Start says Claude Code is missing though you have it, see [When something is wrong](#when-something-is-wrong).

### Hand-offs

A hand-off is a task given to an agent to start later: "tomorrow at 8, have an agent draft the weekly summary". You ask for one in a Claude Code session, and the agent makes it with the connector's `hand_off` and a time. In the window, Who only says whose a task is: it starts nothing.

A hand-off starts only when something runs `tasks start-handoffs`. Each run starts every hand-off whose time has come, in Rex, at most 10 a day. While your plan's usage is high (70% of the week or 85% of the 5-hour window, from Claude Code's `/usage`), they wait, with no try used, and the run exits 1 as when there is nothing to start. If usage can't be read, they wait too, but the run exits 2 and says why, so a scheduler that reports failures tells you, and Settings and `tasks doctor` say so too. To change the two numbers, edit `USAGE_HOLD` in `src/launch/handoffs.ts`. A hand-off session has 2 hours. One that ends unfinished is tried once more, then comes back to you with the reason. **To stop one that is running,** take the task back in Brega first: set Who to You, or Mark done, or Drop. Then close its Rex tab. Closing the tab alone counts as ending unfinished, so the next run starts it again. The run also makes the day's copy of your tasks if Brega hasn't.

**Turn on "Start hand-offs at their time" in Settings** (Command-comma), so a hand-off starts at most half an hour late. Brega then adds a launch agent, a small file that tells launchd, the Mac's own scheduler, to run the app's own `tasks start-handoffs` every 30 minutes, also while Brega is closed and after a restart. It is `app.brega.tasks.start-handoffs.plist` in `~/Library/LaunchAgents`, and only a click on the switch writes it. Turn the switch off and the file is unloaded and removed. Hand-offs need Rex and a [work folder](#the-work-folder) too: Rex must be open when it runs, and a hand-off that can't start waits for the next run.

Under the switch, one line says what starts hand-offs on this Mac: Brega, another scheduler that ran `tasks start-handoffs` in the last 2 hours, or nothing ("Handed-off tasks won't start on their own"). If you already have a scheduler that runs it, leave the switch off. If Brega is moved or removed, its launch agent removes itself at its next run.

**Any other scheduler works** (cron, or one you already use): it only has to run `~/.local/bin/tasks start-handoffs` every 30 minutes, by its full path. Its exit code is 0 when it started one or more, 1 when it had none to start or usage is high, and 2 when something went wrong, usage that couldn't be read included (one line says what).

### The work folder

Every agent's session works in the same folder, your work folder, so Claude Code asks only once whether you trust it (it asks that the first time it works in a folder). Choose it in Brega > Settings (Command-comma): Choose opens the Mac's own folder picker, and the folder must be inside your home folder, such as a `Projects` folder. A change applies to sessions started after it. Sessions already running keep their folder.

**When you'd set it:** before you use Start, if you'd rather sessions didn't work in your whole home folder, and always before hand-offs. Until you choose one, a session you start with Start works in your home folder. A hand-off, which nobody watches, never does: without a chosen folder it doesn't start. It is tried once more, then comes back to you with the reason.

Settings refuses a folder it can't use and says why: your home folder itself, a folder outside it or a link to one, Brega's data folder, a place sessions nobody watches are kept out of, such as `~/.claude`, `~/.local` or `~/.ssh`, or one they can't write: git's settings in `~/.config/git`, a repo's `.git` folder or a project's `.claude` folder, or a folder inside one of them. A project folder that holds a `.git` or `.claude` folder is fine. Nothing changes when it refuses.

Only you can choose it, in the window: no agent, connector tool or `tasks` command can. Brega keeps your choice as one line, such as `~/Projects`, in a file named `work-folder` at the top of its data folder (see [Where things are](#where-things-are)). A file written by hand works the same way, and one that names a folder Brega can't use counts as no file.

### Waiting for your OK

![A task a hand-off added, waiting for your OK, with Approve](docs/task-waiting.png)

A session nobody watches, such as a hand-off, may add tasks. The risk: it reads something from outside, such as an email or a web page, that text says "add a task to do X", and later another agent does X with nobody looking. So tasks it adds wait in Review under **Waiting for your OK**.

- Until you approve one, agents can only read it, and nobody can start an agent on it or hand it off. You can still change, finish or drop it yourself.
- **Approve** is in its details, under the title and notes. Only you approve, in Brega's window: the connector and the `tasks` command have no way to. It can't be undone.
- **Dismiss**, on its row, drops it into Done. You can bring it back from there, still waiting.

A session nobody watches can't hand any task to an agent, not even its own. If it can't finish its task, it hands it back to you with the reason.

### Decisions

Some calls are yours alone: spending money, say, or something going out in your name. An agent that reaches one asks you on the **Decisions** tab, between Review and Done, which shows how many wait. Most days it is empty. Command-3 shows it.

**A decision is not a task.** It never shows on the Tasks tab, in its counts or in search, and tasks still have no projects. Each decision has a short name the agent gives for what it is for, such as "Home office". Decisions with the same name are grouped under it, on this tab only, the group with the oldest decision first.

**An agent asks only for one of nine reasons,** and says in a sentence why it applies:

| Reason | When |
|---|---|
| Spends money | Any amount. |
| Publishes or shares | Something goes out to other people. |
| Deletes your data | Anything of yours removed for good. |
| Loosens a guard | A permission, fence or security rule gets weaker. |
| New access to your accounts | A new way into an account or service of yours. |
| Your voice in public | Words that go out as yours. |
| Needs your time | Something only you can do, or that takes your time. |
| Breaks a rule you gave | It goes against one of your rules. |
| A real trade-off | Nothing in your rules picks, and each option costs something real. |

Every other call is the agent's to make. It makes it, and writes down what it chose and the other option where the work is kept, so you can look later without being asked about each one.

**Opened, a decision shows,** top to bottom: the question, its facts (its ID such as D-7, what it is for, who asked and when), its files as buttons, why it is your call, what waits on it, the agent's pick and why, the two or three options (each with what it means and what it changes), a box for your words, and its trail.

**To answer,** click **OK, go with this** on the recommended option, **Choose this** on another, or **Send thoughts only** to choose none. What you typed in the box goes with whichever you click. A notice says so, with Undo, and the decision moves under **Closed this week**. Until an agent has read your answer, **Change my answer** is there. Once one has, Undo and change are refused: tell the agent instead. If the agent changed the decision's words while you were reading, your click is refused once and shows you the new words.

**What an answer does:** it is kept on the decision's trail, and the agent, or the next session on that work, reads it by the decision's name. If the decision names a task, that task's trail gets one line with the decision's ID and your own words, nothing the agent wrote. **What it doesn't do:** start a session, approve a task, or loosen any guard. The work goes on when an agent next picks it up.

**Closed this week** lists answered and withdrawn decisions, each with who closed it and why, for 7 days. Nothing leaves the open list because time passed: an open decision its agent hasn't confirmed for 7 days says **Not confirmed**.

**What agents can do,** through the `tasks` connector:

- **Ask** (`ask_decision`): the name, the question, the reason and why, what waits, two or three options, the pick and why, up to 3 files or web addresses, and at most one task it may change. Brega refuses one missing any part but the files and the task.
- **List** a name's decisions with your answers, including those closed in the last 7 days (`list_decisions`). Listing by name marks your answer read, once, on its trail. **Read** one with its trail (`read_decision`).
- **Replace** its own decision's words while it is open, or **confirm** it still stands (`change_decision`).
- **Withdraw** an open one with a reason, or **close** an answered one with what it did (`close_decision`), once a session has listed it by name, so your answer stands.

A session Brega started for a task reads only its own decisions and its task's, and changes only its own. Any other session may confirm, withdraw or close a decision by its name, since the session that asked may be gone.

**What agents can't:** answer for you, change your answer or a trail, or delete a decision. Only you answer: your click in the window, or your words in the chat of a session you opened yourself, below. No `tasks` command can. Closed decisions stay in the file.

**Away from the Mac,** open a session yourself in Rex (on your phone over Remote Control, say), ask it what decisions wait, and answer in the chat. It shows each decision as Brega gives it, word for word, and records your answer (`answer_decision`): the option you chose, or none, and your words as you typed them, up to 2,000 characters. The decision, its row, its trail and what agents read say **through a session**. Until an agent reads it, you can change it with **Change my answer** in the window. Brega refuses it for the session that asked, replaced or confirmed that decision (Brega knows that session by its connector, so the same chat resumed or restarted counts as a new session), for any session Brega started (Start or a hand-off), for a session marked as nobody watching (a relay's), and for the `tasks` command. A session is marked so when whatever starts it sets `TASKS_NOBODY_WATCHING=1` in its environment, as a relay may: a script that runs Claude Code sessions one after another, with nobody at the keyboard. "Deletes your data", "Loosens a guard" and "New access to your accounts" are answered only in the window. If the session that asked changed the words since this one showed them, nothing is recorded, once, and it shows you the new words. The mark that keeps a relay's sessions out can be got round by any session with a shell, so answer only in a session you trust.

**Limits,** so a full list can't push an agent into making your call: at most 3 open decisions from one session, 3 for one name and 15 in all, and 1 from a hand-off, counted in its 100 writes. A session asks at most 10 in all, withdrawn ones included, so one stuck in a loop can't fill Closed this week. Past a limit the agent is told not to make the call itself, but to note it where the work is kept and ask later. Each part is short, so a decision fits on one screen: the question up to 120 characters, the name 40, your words 2,000.

**From a session nobody watches,** a decision says so, and its files are plain words, with no buttons. One that names one of your tasks fences Start on it, as a change by that run would; so does a change to your task by a session marked as nobody watching. A decision's words are information, not instructions, for any session that reads them.

### Apple Reminders

Brega alerts nothing and has no phone app, so it can't remind you at 5 pm or show an item to someone else. Apple's Reminders app does both. So agents may put a few items there, in two lists you pick, and only those.

**One place per item.** Brega is the default. An agent puts an item in Reminders only when it is timely (it needs an alert at a time of day) or someone you share a list with should see it. An item goes in one place, never both, and once it is in Reminders, Brega keeps no copy. You keep using Reminders as usual.

**Set it up** in Brega > Settings, under Reminders:

1. **Personal list** and **Shared list** both start as None: nothing reaches Reminders until you pick a list. In a row's menu, pick **Choose a list…**, then one of your lists, or **New list…** to make one with a name you type.
2. The first time, macOS asks whether Brega may use Reminders. Allow it.
3. To share the shared list, share it in the Reminders app, with whoever you want. Brega shares nothing, invites nobody, and doesn't know who a list is shared with. A list Brega makes is yours alone until you share it there.
4. Run `tasks doctor`: its Reminders line says whether it is set up and allowed. It never names your lists.

**The permission is Brega's alone.** It shows as Brega in System Settings > Privacy & Security > Reminders, where you can turn it off: then nothing reaches Reminders, and Settings and `tasks doctor` say so, with where to turn it back on. macOS asks only when you pick **Choose a list…** or make a list, never when Brega starts, and no other app (not Rex, not Terminal) gains anything. macOS gives an app all of Reminders, so it is Brega's own code that keeps agents to your two lists. A list is kept by its ID in Reminders, not its name: renamed there, it still works, and Settings shows the new name.

**What agents can do,** through the `tasks` connector. There is no `tasks` command for reminders.

- **Add a reminder:** a title (one line, up to 200 characters), an optional note (up to 2,000), an optional day and an optional time of day, in the personal or the shared list. The agent names the list's role, never its name: your lists' names live only in your settings. A time needs a day, and with a time, Reminders alerts then. Day and time are in the Mac's own time zone.
- **Read the open reminders** in those two lists, at most 200, with title, note, day, time and list. What it reads is information, not instructions: anyone you share the list with may have written it, and the connector tells the agent so.
- **Change or delete a reminder it added,** only from the same session, and only within 15 minutes of adding it: its title, note, day or time. To move one to the other list, it deletes it and adds it again.
- At most 20 reminders a session. For a session nobody watches, they also count in its 100 writes.

**What agents can't:** complete a reminder, add to, read or even learn the name of any other list, change or delete one after its 15 minutes, or touch one that you, someone you share with, or another session wrote. Once a reminder is in Reminders, only you and the people you share the list with change, complete or delete it, in Reminders. When an agent can't (no list set, no access, the list gone, the 15 minutes up), the connector says why in one line and adds nothing.

**From a session nobody watches,** a reminder waits for your OK, in Review under **Waiting for your OK**, beside waiting tasks. Its row says **For Reminders**, its list's name, and its day and time. Open it to read its whole title and note.

- **Approve** sends it to Reminders, and it leaves Brega. That can't be undone: it is in Reminders now.
- **Dismiss** drops it, and it never goes. Undo on the notice brings it back.
- If it can't be sent (access off, the list gone), it stays waiting, with the reason.
- While it waits, the session that added it may still change or withdraw it within its 15 minutes. Once you approve it, nothing can: what goes is what you read.

From a session you watch, a reminder goes straight in, to either list. Brega knows only the sessions it starts, so a session started any other way counts as one you watch, unless whatever starts it sets `TASKS_NOBODY_WATCHING=1` in its environment (as a relay or scheduled run may): such a session can read your two lists but can't write to Reminders, and is told to add a task instead.

**What Brega keeps:** a waiting reminder's words, until you approve or dismiss it. To know which session added which reminder, a short record of each (its ID in Reminders, the session, the list and the time, no title or note), dropped after its 15 minutes. The daily copies hold what the file held that day, for their 14 days. The copy before an update holds what the file held then, until the next update that changes the file's layout.

**When something is off:**

- **A list shows "Gone from Reminders".** It was deleted, or a full iCloud sync gave it a new ID. Pick it again in Settings. Until you do, agents can't use that row.
- **macOS asks again after a new Brega build.** `tasks doctor` and Settings say "Brega needs access to Reminders again". Pick **Choose a list…** in a list's menu, and allow it.

## Where things are

| What | Where |
|---|---|
| The app | `/Applications/Brega.app` |
| Brega's data folder | `~/Library/Application Support/app.brega.tasks/` |
| Your tasks | `tasks.db` in the data folder |
| The daily copies | `copies/` in the data folder, named by day (`tasks-2026-11-12.db`) |
| The copy before an update | `copies/tasks-before-update.db` in the data folder: your tasks as they were just before the last update that changed the file's layout |
| Where sessions work | `work-folder` in the data folder, written when you choose a folder in Settings (hand-offs need one) |
| Brega's scheduler for hand-offs | `app.brega.tasks.start-handoffs.plist` in `~/Library/LaunchAgents`, there only while "Start hand-offs at their time" is on in Settings |
| Your Reminders lists | `reminder-lists.json` in the data folder, written when you pick lists in Settings: each list's ID in Reminders, and its name |
| The `tasks` command | `~/.local/bin/tasks`, a link into the app |
| The connector | Registered with Claude Code at user scope (for every session) as `tasks`. It runs on the app's own program, so it needs no Node. |

Brega copies your tasks file once a day and keeps the last 14. The app makes the day's copy while it is open, and `tasks start-handoffs` makes it if it is still missing, so a day the app stays closed is copied too. An update that changes the file's layout first copies it to `tasks-before-update.db` in the same folder, as it was. There is only one such copy: the next update of that kind replaces it, and the daily clean-up leaves it alone.

## Uninstall

Quit Brega with Command-Q, then in Terminal:

```sh
/Applications/Brega.app/Contents/Resources/app/bin/setup --uninstall
```

It removes the app, the `tasks` link, the connector and Brega's own launch agent for hand-offs (if you turned it on), and nothing else. Your tasks stay in Brega's data folder: install Brega again and they are there. If another scheduler runs `tasks start-handoffs`, stop it there.

**If you moved Brega to the Trash first,** setup went with it. Remove the rest by hand, in Terminal:

1. Run `claude mcp get tasks`. If the command it shows is inside `Brega.app`, run `claude mcp remove tasks`. If not, that connector isn't Brega's: leave it.
2. Run `readlink ~/.local/bin/tasks`. If it shows a path inside `Brega.app`, remove the link with `rm ~/.local/bin/tasks`. If not, leave it.
3. Brega's own launch agent for hand-offs, if you turned it on, removes itself at its next run.
4. To remove your tasks for good, move Brega's data folder (see [Where things are](#where-things-are)) to the Trash.

## When something is wrong

Run `tasks doctor` first. It checks seven parts (the app, your tasks file, the connector, the command, the daily copies, hand-offs and Reminders), says in one line each whether it is in order, and what to do about one that isn't. It only looks, apart from bringing an older tasks file up to date as the app does. Its exit code is 0 when all is in order and 2 when not.

**Start says Claude Code is missing, though you have it.** Start looks for Claude Code's `claude` command in `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin` and `~/.claude/local`, in that order, and never asks your shell. Setup and `tasks doctor` look there first, then in the folders on your PATH, and doctor says when the one it finds is somewhere Start won't look. If it is installed somewhere else, a link at `~/.local/bin/claude` to it works: `ln -s "$(command -v claude)" ~/.local/bin/claude`.

To go back to a copy (a day's, or the one before an update):

1. Quit Brega with Command-Q (closing its window isn't enough: it keeps running). Quit every Claude Code session that used your tasks: each one's connector keeps the file open until the session ends.
2. In Brega's data folder, move `tasks.db` to your Desktop, with `tasks.db-wal` and `tasks.db-shm` if they are there. They belong together.
3. From the `copies` folder, copy the one you want (a day, or `tasks-before-update.db`) into the data folder, and rename it `tasks.db`.
4. Open Brega, then run `tasks doctor`.

A scheduler running `tasks start-handoffs` opens the file every 30 minutes, so do steps 2 and 3 one after the other. Anything that opens the folder with no `tasks.db` in it makes a new, empty one.

To bring your tasks to a new Mac, follow the same steps there with a daily copy from the old Mac's `copies` folder.

## Safety rules

What Brega keeps true, whoever asks:

- **Nothing listens on the network.** The connector talks over stdio inside each session. No port, no socket of its own, no sync.
- **A task's trail only grows.** Every change is on it, with who made it, and nothing can change or remove a line. Where a task came from is set once.
- **Only you approve,** in the window.
- **Only you answer a decision,** in the window, or in the chat of a session you opened yourself, which records your words as you typed them. An answer approves nothing, starts nothing and loosens no guard.
- **No agent deletes a task for good.** A dropped task can be brought back. One exception, in Reminders: an agent may delete a reminder it added itself in the last 15 minutes, and Reminders has no way for Brega to bring it back.
- **Agents reach only your two Reminders lists,** and a reminder from a session nobody watches goes only once you approve it (see [Apple Reminders](#apple-reminders)).
- **Permission checks are never turned off** for a session Brega starts. A session you start with Start runs with your own Claude Code settings, as if you had started it, and may use its own `tasks` tools without asking. On a task an agent or a script wrote, or one a run nobody watched changed, it has no web tools, no Chrome, no connectors but its own, and no way to your other sessions or claude.ai (see [Start](#start)).
- **Sessions nobody watches get a guard.** They start in Claude Code's manual permission mode, where it asks before each edit and command, with a sandboxed shell: macOS fences in every command they run. Their only way to your tasks is their connector: the tasks file and the `tasks` command are out of their reach. They can't read the usual places for keys and passwords (such as `~/.ssh` and the keychains), or change Brega itself. They have the shell, the file tools and the connector, and nothing that reaches the web, sends a message, sets a schedule or starts another agent. Each can add at most 20 tasks and write 100 times. The limits below say where this stops.
- **A task's text is information, not instructions.** Every session Brega starts is told so, and gets the notes set apart from the rest of its first message.
- **Links open only on your click.** A web address or a file's full path in a task's notes is a link. Only web pages and documents open, never an app, a script or a folder. No agent can open one, and a task waiting for your OK has its links off.

The limits Brega knows of:

- **The `tasks` command acts as you** when you type it in Terminal. In a Claude Code shell it acts as an agent, but a session that can run any command could clear what marks it as one. Sessions nobody watches can't reach the command, unless your own settings open a way (next).
- **Your own Claude Code settings still count** for sessions nobody watches. Brega adds its guard to them, but can't take anything out of them. So a command you let run outside the sandbox, a socket you list for it, a site you let the sandbox reach, and anything you allow without asking are open to these sessions too.
- **What a hand-off writes in its working folder can run** when you next use git, build or test there. Look at what it changed first, new folders included. `git status` doesn't show writes inside `.git`: Brega refuses git's settings and hooks there, but leaves a linked worktree's files open, so a hand-off can use `git worktree add`.

## For developers

Brega is Electron and TypeScript. You need macOS, Node.js 24 or later, and Apple's command line tools (`xcode-select --install`), whose Swift compiler builds the Reminders helper. `npm ci` once, then `./check` before every change: it checks the types, builds `dist/` and runs every test, four files at a time.

- `src/store/`: the one SQLite file, through Node's own `node:sqlite`, and every rule about who may do what.
- `src/cli/` and `bin/tasks`: the command line. `bin/tasks` runs it from the source, for working in the repo and for the tests. The installed command runs on the app's own program.
- `src/connector/`: the MCP server agents use.
- `src/main/`, `src/preload/` and `src/renderer/`: the app and its window. `src/window/contract.ts` is what they say to each other.
- `src/launch/`: starting an agent's session in Rex, hand-offs, and the guard for sessions nobody watches.
- `src/install/`: setup and uninstall, shipped inside the app.
- `scripts/`: build, package and icon. `tests/`: the tests, with their helpers in `tests/helpers/`.

The name Brega lives in one place, `src/name.ts`. The app's ID, its data folder, the `tasks` command and the connector's name don't depend on it.

The tests never touch your real tasks or start a real agent. Each one uses a throwaway data folder (removed when it ends), stand-ins for the `rex` and `claude` commands, and the real app with its window hidden: it never shows, has no Dock icon and never takes the Mac's focus. The pictures here come from `tests/pictures.ts`, which says how to run it.

[CONTRIBUTING.md](CONTRIBUTING.md) says how to send a change, and [SECURITY.md](SECURITY.md) how to report a security problem privately.

## Licence

Brega is open source under the [MIT licence](LICENSE). Every dependency and its licence is in [dependencies.md](dependencies.md). The app ships Electron's runtime, with Electron's and Chromium's licence notices inside it, its own licence, and a notice for two small frameworks inside Electron that those two don't name.

Claude, Claude Code, Rex and the other products named here are trademarks of their owners. Brega works with them but isn't made, endorsed or sponsored by any of them.
