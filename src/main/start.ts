// The main process's side of Start (contract: agents, start, showInRex).
// Everything here acts as you in the window, so a session started from
// here counts as watched. Where Rex, Claude Code and the agent files are is
// worked out at each click (src/launch/setup.ts), so the app opens even on
// a Mac without them, and Start says what is missing. Since Batch 14 the
// open task is told before a click too (startFacts): Start is greyed with
// what this Mac lacks and where to get it, and a hand-off nothing on this
// Mac will start says so. Since Batch 25 (F-7) it names every tool missing
// at once, and gives the address as plain words to copy.

import { agentLabel, agentsFolder, listAgents } from "../launch/agents.ts";
import { NOT_SWITCHED, showInRex, startOnTask } from "../launch/index.ts";
import { sessions as rexSessions } from "../launch/rex.ts";
import { handoffsStarter } from "../launch/scheduler.ts";
import { CLAUDE_URL, launchSetup, REX_URL, rexCommand, rexHere, SetupMissing, startNeeds } from "../launch/setup.ts";
import { StoreError, type Store, type Task } from "../store/index.ts";
import { testSetting } from "../test-settings.ts";
import type { ActionResult, AgentChoice, Detail } from "../window/contract.ts";
import { REX_NOT_RUNNING } from "../renderer/start/state.ts";
import { forWindow, runningWords, startedWords } from "./said.ts";
import { isId, YOU } from "./you.ts";

export interface StartAnswers {
  agents(): AgentChoice[];
  start(id: unknown, agent: unknown): Promise<ActionResult>;
  showInRex(sessionId: unknown): Promise<ActionResult>;
}

/**
 * An address as plain words to copy: the window has nothing to click there,
 * so it shouldn't look like a link (Batch 25, F-7).
 */
const plainAddress = (url: string) => url.replace(/^https:\/\//, "");

/** What greyed Start says this Mac lacks, in the window: every tool missing at once, Claude Code first (Batch 25, F-7). */
export const START_NEEDS_CLAUDE = `Start needs Claude Code. Get it at ${plainAddress(CLAUDE_URL)}.`;
export const START_NEEDS_REX = `Start needs Rex, which runs the agent's session. Get it at ${plainAddress(REX_URL)}.`;
export const START_NEEDS_BOTH = `Start needs Claude Code and Rex, which runs the agent's session. Get them at ${plainAddress(CLAUDE_URL)} and ${plainAddress(REX_URL)}.`;
/** Show in Rex on a Mac without Rex. */
export const SHOW_NEEDS = `Show in Rex needs Rex. Get it at ${plainAddress(REX_URL)}.`;

/** What Start needs that this Mac lacks, in the window's words, or null. */
export function windowStartNeeds(env: NodeJS.ProcessEnv = process.env): string | null {
  const missing = startNeeds(env);
  if (missing.claude) return missing.rex ? START_NEEDS_BOTH : START_NEEDS_CLAUDE;
  return missing.rex ? START_NEEDS_REX : null;
}

/** How the launcher's Show in Rex begins when Rex didn't find the tab (src/launch/index.ts). */
const TAB_NOT_FOUND = "Couldn't find its tab in Rex";

/** Whether Rex answers: false when it isn't running. */
const rexAnswers = (rex: string) =>
  rexSessions(rex).then(
    () => true,
    () => false,
  );

/** A click's setup, or why there is none, in plain words. */
function setupOr(env: NodeJS.ProcessEnv) {
  try {
    return { setup: launchSetup(env) };
  } catch (e) {
    if (e instanceof SetupMissing || e instanceof StoreError) return { missing: e.message };
    throw e;
  }
}

/**
 * What the open task's top says about this Mac (Batch 14): what Start needs
 * that it lacks, and, on a task handed to an agent for later, whether
 * nothing here will start it. Worked out each time the task is read, so a
 * tool installed meanwhile counts at once.
 */
export function startFacts(task: Task, env: NodeJS.ProcessEnv = process.env): Pick<Detail, "startNeeds" | "handoffsStart"> {
  const facts: Pick<Detail, "startNeeds" | "handoffsStart"> = { startNeeds: windowStartNeeds(env) };
  if (task.handoffAt !== null && task.who !== null && handoffsStarter(env) === false) facts.handoffsStart = false;
  return facts;
}

export function startAnswers(store: Store, env: NodeJS.ProcessEnv = process.env): StartAnswers {
  return {
    agents: () => listAgents(agentsFolder(env)),

    async start(id, agent) {
      if (!isId(id)) return { ok: false, code: "invalid", message: "That isn't a task." };
      if (typeof agent !== "string" || agent === "") return { ok: false, code: "invalid", message: "Pick an agent to start." };
      // What greyed Start says, if this Mac lost Claude Code or Rex since the task was read.
      const needs = windowStartNeeds(env);
      if (needs !== null) return { ok: false, code: "failed", message: needs };
      const found = setupOr(env);
      if ("missing" in found) return { ok: false, code: "failed", message: found.missing! };
      try {
        // Whether it was the person's: then the notice says it is under Agents now (Batch 10, F-4).
        let wasMine = false;
        try {
          wasMine = store.getTask(YOU, id).who === null;
        } catch {
          // No such task: the start says so.
        }
        const result = await startOnTask(store, found.setup, YOU, id, agent);
        // In the window's words: the task by its title, the agent by its label (F-7).
        // The launcher's "wasn't started on T-5:" made "that task" first, so a title holding `": ` can't be read as the reason (B23-5).
        if (!result.ok) return { ...result, message: result.code === "running" ? runningWords(store, id) : forWindow(store, result.message.replace(`wasn't started on T-${id}: `, "wasn't started on that task: "), result.code) };
        const title = store.getTask(YOU, id).title;
        return { ok: true, message: startedWords(agentLabel(result.session.agent), title, wasMine) };
      } catch (e) {
        console.error(e);
        return { ok: false, code: "failed", message: "Something went wrong, and nothing was started." };
      }
    },

    async showInRex(sessionId) {
      if (!isId(sessionId)) return { ok: false, code: "invalid", message: "That isn't a session." };
      // Only Rex: Show in Rex needs nothing else (not Claude Code).
      if (rexHere(env) === false) return { ok: false, code: "failed", message: SHOW_NEEDS };
      let rex: string;
      try {
        rex = rexCommand(env);
      } catch (e) {
        if (e instanceof SetupMissing) return { ok: false, code: "failed", message: e.message };
        throw e;
      }
      try {
        const result = await showInRex(store, { rex, open: testSetting(env, "open") || undefined }, YOU, sessionId);
        if (result.ok) return result;
        // Its words name a tab by its own name, which may hold a "T-5" that isn't a reference.
        if (result.message.startsWith(NOT_SWITCHED)) return result;
        // Its tab couldn't be found because Rex isn't running: said as Start says it, with the step to take (Batch 25, F-12).
        if (result.message.startsWith(TAB_NOT_FOUND) && !(await rexAnswers(rex))) return { ok: false, code: "failed", message: REX_NOT_RUNNING };
        return { ...result, message: forWindow(store, result.message, result.code) };
      } catch (e) {
        console.error(e);
        return { ok: false, code: "failed", message: "Something went wrong, and Rex wasn't shown." };
      }
    },
  };
}
