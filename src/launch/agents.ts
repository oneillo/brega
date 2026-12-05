// The agents Start can start, and which one it offers first (spec, "One
// click"; roadmap T14). The list is plain Claude and the agent files on this
// Mac (~/.claude/agents/). For a task you typed yourself, the agent
// offered first is a match of the task's words against what each agent file
// says the agent is for: plain word counting on the Mac, no model call.

import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Task } from "../store/index.ts";
import { agent as agentsName, agentLabel } from "../store/inputs.ts";
import { StoreError } from "../store/types.ts";
import { underTest } from "../under-test.ts";

export { agentLabel };

/** Plain Claude: no agent file, the name `who` holds for it. */
export const PLAIN_CLAUDE = "claude";

/** Points the list at another folder of agent files (tests, trial runs). */
export const AGENTS_DIR_ENV = "TASKS_AGENTS_DIR";

/** One agent Start can start. */
export interface AgentChoice {
  /** The name `who` and `suggestedAgent` hold: the agent file's name ("writer"), or PLAIN_CLAUDE. */
  name: string;
  /** How the window says it: "Writer", "Claude". */
  label: string;
  /** What the agent says it is for (its file's description), "" for plain Claude. */
  about: string;
}

/** An agent's name as the store takes it (inputs.ts): letters, digits, - and _. */
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
/** More files than this in the folder are not read. */
const MOST_FILES = 100;
/** Only the start of a file is read: the description is at the top. */
const READ_BYTES = 64 * 1024;

/**
 * The folder of agent files: AGENTS_DIR_ENV if set, else ~/.claude/agents.
 * Set but empty, null: no agent files, plain Claude only (a launcher that
 * has none says so to its sessions' connectors this way). Under the test
 * runner with none set, null too: a test never reads the real agent files
 * by forgetting to set it.
 */
export function agentsFolder(env: NodeJS.ProcessEnv = process.env): string | null {
  const set = env[AGENTS_DIR_ENV];
  if (set !== undefined) return set === "" ? null : set;
  if (underTest(env)) return null;
  return join(homedir(), ".claude", "agents");
}

/** The first bytes of a file, as text. */
function head(file: string): string {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.alloc(READ_BYTES);
    const n = readSync(fd, buffer, 0, READ_BYTES, 0);
    return buffer.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** A value in the front matter, without quotes. */
function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) return v.slice(1, -1);
  return v;
}

/**
 * The name and description in a file's front matter (the block between two
 * "---" lines at the top). A description may be on one line, or on the
 * indented lines after "description: |" or "description: >".
 */
export function frontMatter(text: string): { name?: string; description?: string } {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return {};
  const found: { name?: string; description?: string } = {};
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim() === "---") break;
    const m = /^(name|description):\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, key, rest] = m as unknown as [string, "name" | "description", string];
    if (/^[|>][+-]?\s*$/.test(rest.trim())) {
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) block.push(lines[++i]!.trim());
      found[key] = block.join(" ");
    } else {
      found[key] = unquote(rest);
    }
  }
  return found;
}

/**
 * Plain Claude first, then each agent file in `folder` (by default
 * agentsFolder()), by name. An agent's name is its file's own `name`, or
 * else the file's name; a file whose name the store wouldn't take, or that
 * would pass for plain Claude, is left out, and so is a second file for
 * the same agent in other capitals. A folder that isn't there gives plain
 * Claude only; one that is there but can't be read gives null.
 */
export function readAgents(folder: string | null = agentsFolder()): AgentChoice[] | null {
  const plain: AgentChoice = { name: PLAIN_CLAUDE, label: "Claude", about: "" };
  if (folder === null) return [plain];
  let files: string[];
  try {
    files = readdirSync(folder).filter((f) => f.endsWith(".md")).sort().slice(0, MOST_FILES);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? [plain] : null;
  }
  const found = new Map<string, AgentChoice>();
  for (const file of files) {
    const path = join(folder, file);
    let text: string;
    try {
      if (!statSync(path).isFile()) continue;
      text = head(path);
    } catch {
      continue;
    }
    const meta = frontMatter(text);
    const own = meta.name?.trim();
    const name = own && NAME.test(own) ? own : file.slice(0, -3);
    const key = name.toLowerCase();
    if (!NAME.test(name) || key === PLAIN_CLAUDE || found.has(key)) continue;
    found.set(key, { name, label: agentLabel(name), about: (meta.description ?? "").replace(/\s+/g, " ").trim() });
  }
  return [plain, ...[...found.values()].sort((a, b) => a.name.localeCompare(b.name))];
}

/** As readAgents, with plain Claude only when the folder can't be read: for what is only shown or offered. */
export function listAgents(folder: string | null = agentsFolder()): AgentChoice[] {
  return readAgents(folder) ?? [{ name: PLAIN_CLAUDE, label: "Claude", about: "" }];
}

/** The agent a name means among `agents`, whatever its capitals ("Writer" and "WRITER" are writer), or null (Batch 7, R-2). */
export function findAgent(name: string, agents: readonly AgentChoice[]): AgentChoice | null {
  const key = name.trim().toLowerCase();
  return agents.find((a) => a.name.toLowerCase() === key) ?? null;
}

/** A name as the agent's own (its file's), when `agents` has it; else as it is, so a name the Mac lacks isn't lost. */
export const ownName = (name: string, agents: readonly AgentChoice[]) => findAgent(name, agents)?.name ?? name;

/**
 * The agent `name` means on this Mac, as its own name ("Writer" gives
 * "writer"), for a caller about to keep it on a task: the connector and the
 * command line (Batch 7, R-2). Plain Claude is always there. A name that
 * isn't an agent's name at all is refused in the store's words; a name the
 * Mac has no agent for is refused in one plain line that names the ones it
 * has; and when the agent files can't be read, every name but plain
 * Claude's is refused, rather than any name taken.
 */
export function agentHere(name: string, folder: string | null = agentsFolder()): string {
  agentsName(name);
  if (name.toLowerCase() === PLAIN_CLAUDE) return PLAIN_CLAUDE;
  const agents = readAgents(folder);
  if (agents === null) throw new StoreError("invalid", `The agents on this Mac couldn't be read, so only "${PLAIN_CLAUDE}" can be named now.`);
  const found = findAgent(name, agents);
  if (found) return found.name;
  throw new StoreError("invalid", `This Mac has no agent called "${name}". Use one it has: ${agents.map((a) => a.name).join(", ")}.`);
}

/**
 * The agent a task's words match, for a task you typed yourself that
 * has no agent on it and none suggested: the one Start offers, which
 * Suggested agent shows as a guess (Batch 7, R-7). Null otherwise, and
 * null when Start offers another agent, the one whose session last stopped
 * on it (`stopped`, as startWith takes it), so Suggested agent never shows
 * a guess Start doesn't offer (Batch 15).
 */
export function wordGuess(task: Task, agents: AgentChoice[], stopped: string | null = null): string | null {
  if (task.who || task.suggestedAgent || task.origin.kind !== "you") return null;
  const guess = suggestAgent(task.title, task.notes, agents);
  const last = stopped === null ? null : findAgent(stopped, agents);
  return last && guess !== last.name ? null : guess;
}

/**
 * The agent the Start button names: the one the task is handed to (who),
 * else its suggested agent, else the agent whose session last stopped on
 * it before it was done (`stopped`), if this Mac has it (Batch 15, item 1:
 * "Writer stopped before it was done" sits above Start, so Start offers
 * Writer again), else for a task you typed yourself a match of its words
 * against what each agent is for (no model call), else plain Claude. A name
 * on the task is given as the agent's own, whatever its capitals there, so a
 * task that holds "Writer" starts the writer. Only the window asks with
 * `stopped`: the store, the connector and the command line are as before.
 */
export function startWith(task: Task, agents: AgentChoice[], stopped: string | null = null): string {
  if (task.who) return ownName(task.who, agents);
  if (task.suggestedAgent) return ownName(task.suggestedAgent, agents);
  const last = stopped === null ? null : findAgent(stopped, agents);
  if (last) return last.name;
  return wordGuess(task, agents) ?? PLAIN_CLAUDE;
}

// The word match ------------------------------------------------------------------
// Batch 13 (L-3: "Water the plants" guessed Trainer, as "plants" started
// "plans"): a guess only on a strong match, else none, and Start names plain
// Claude. Tried on thirty made-up tasks, counted before and after, in
// tests/launch-guess.test.ts.

/** Words that say nothing about which agent fits. */
const STOP = new Set(
  (
    "a about above across after again against all along also am among an and any are around as at be because been before behind being below beside between beyond both but by can " +
    "could did do does doing done down during each even every few for from further get gets got had has have having he her here hers him " +
    "his how i if in into is it its itself just let like make makes many may me might more most much must my need needs no nor not now " +
    "of off on once only onto or other our ours out over own per please same she should so some still such than that the their theirs them " +
    "then there these they this those through to too toward towards under until up upon us use used uses using very via was we were what when " +
    "where which while who whom why will with within without would yes yet you your yours " +
    "task tasks thing things stuff today tomorrow week weeks day days month time new next last first one two three help work " +
    "agent agents claude person someone something anything everything"
  ).split(" "),
);

/** A word cut to its stem, roughly: "drafting", "drafts" and "draft" are one. */
function stem(word: string): string {
  let w = word;
  if (w.length > 5 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 4 && /(ss|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

/** The stems of a text's meaningful words, each with the length of its longest word as typed ("taxes": "tax", 5). */
function stems(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const raw of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 3 || STOP.has(raw) || /^\d+$/.test(raw)) continue;
    const s = stem(raw);
    if (s.length >= 3 && !STOP.has(s)) out.set(s, Math.max(out.get(s) ?? 0, raw.length));
  }
  return out;
}

/**
 * What an agent says it is for, as stems: its description, its name, and
 * for a name in -er what it does ("researcher" also gives "research",
 * "writer" gives "write"), so a task that says what the agent does finds it.
 */
function agentWords(agent: AgentChoice): Set<string> {
  const parts = agent.name.toLowerCase().split(/[-_]+/);
  const does = parts.filter((p) => p.length > 4 && p.endsWith("er")).map((p) => p.slice(0, -2));
  return new Set(stems(`${agent.about} ${parts.join(" ")} ${does.join(" ")}`).keys());
}

/** How much of the notes is read for the match. */
const NOTES_READ = 2000;
/** The best agent's score must be at least this many times the next one's: a clear lead. */
const LEAD = 3;

/**
 * The agent whose description matches the task's words strongly, or null.
 * A word counts when the task and the agent's description (or its name)
 * have it whole, after plain endings come off: never the start of another
 * word, so "plants" isn't "plans" and "package" isn't "packing". Each word
 * in common counts toward that agent: 1 from the title, half from the
 * notes, half again for a word under five letters as typed, and split
 * between the agents that have it (a word they all have, nothing). The best
 * agent needs at least 1 (one long title word, or two weaker ones) and at
 * least three times the next agent's score. So "Draft the blog intro"
 * suggests a writer, while "Water the plants" and "Blog post about my
 * training block" suggest nobody.
 */
export function suggestAgent(title: string, notes: string, agents: AgentChoice[]): string | null {
  const candidates = agents
    .filter((a) => a.name !== PLAIN_CLAUDE && a.about.trim() !== "")
    .map((a) => ({ name: a.name, words: agentWords(a) }));
  if (candidates.length === 0) return null;

  // Each word of the task, with its weight: from the title if it is there, else from the notes.
  const weights = new Map<string, number>();
  for (const [s, typed] of stems(notes.slice(0, NOTES_READ))) weights.set(s, 0.5 * (typed >= 5 ? 1 : 0.5));
  for (const [s, typed] of stems(title)) weights.set(s, typed >= 5 ? 1 : 0.5);

  const scores = candidates.map((agent) => {
    let score = 0;
    for (const [s, weight] of weights) {
      if (!agent.words.has(s)) continue;
      const sharedBy = candidates.filter((c) => c.words.has(s)).length;
      if (candidates.length > 1 && sharedBy === candidates.length) continue;
      score += weight / sharedBy;
    }
    return { name: agent.name, score };
  });
  scores.sort((a, b) => b.score - a.score);
  const [best, second] = scores;
  if (!best || best.score < 1) return null;
  if (second && second.score * LEAD > best.score) return null;
  return best.name;
}
