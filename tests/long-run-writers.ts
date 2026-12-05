// Several writers at once (roadmap Batch 6, item 3): the window, three
// connectors and the command line, each as its own program, all writing to
// one tasks file for a while: as fast as they can, or with a short pause
// between one task and the next. Each adds tasks and finishes them; the
// connectors also write trail lines. Afterwards every write that said it
// worked is in the file, and none said it failed.

import "./long-run-clock.ts";
import { execFile } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { databaseFile } from "../src/store/index.ts";
import { BIN } from "./helpers/cli-run.ts";
import { connect } from "./helpers/connector-client.ts";
import { childEnv, scratchFolder } from "./helpers/scratch.ts";
import { launchApp } from "./helpers/window.ts";
import { firstDrawn } from "./window-lists-screen.ts";

export interface Tally {
  who: string;
  /** Writes that said they worked. */
  writes: number;
  /** Writes that said they failed, with what they said. */
  failed: string[];
  /** Tasks it added, by title, and whether it then finished each. */
  added: Map<string, boolean>;
  /** Trail lines it added. */
  lines: string[];
  /** The longest one write took, waiting its turn included. */
  slowestMs: number;
}

export interface Together {
  seconds: number;
  pauseMs: number;
  tallies: Tally[];
  /** Writes that said they worked but aren't in the file. */
  lost: string[];
  tasksInFile: number;
}

const tally = (who: string): Tally => ({ who, writes: 0, failed: [], added: new Map(), lines: [], slowestMs: 0 });

/** Time one write, and count it. */
async function timed<T>(t: Tally, what: string, write: () => Promise<{ ok: boolean; value?: T; said?: string }>): Promise<T | null> {
  const began = performance.now();
  let result: { ok: boolean; value?: T; said?: string };
  try {
    result = await write();
  } catch (error) {
    result = { ok: false, said: (error as Error).message };
  }
  t.slowestMs = Math.max(t.slowestMs, performance.now() - began);
  if (!result.ok) {
    t.failed.push(`${what}: ${result.said}`);
    return null;
  }
  t.writes++;
  return result.value ?? (null as T | null);
}

/** `tasks <args>` as its own program, without holding up the others. */
function tasksCommand(folder: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(BIN, args, { env: childEnv(folder), timeout: 30_000 }, (error, out, err) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, out, err });
    });
  });
}

const pause = (ms: number) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

/** Write together for `seconds`, each writer pausing `pauseMs` after each task (0: as fast as it can). */
export async function writeTogether(t: TestContext, seconds: number, pauseMs = 0): Promise<Together> {
  const folder = scratchFolder(t);
  const { page } = await launchApp(t, { folder });
  await firstDrawn(page);
  const connectors = await Promise.all([1, 2, 3].map(() => connect(t, folder)));
  const until = Date.now() + seconds * 1000;
  const going = () => Date.now() < until;

  const windowTally = tally("the window");
  const windowWrites = async () => {
    for (let i = 1; going(); i++) {
      const title = `From the window ${i}`;
      const id = await timed(windowTally, `adding ${title}`, async () => {
        const r = await page.evaluate((title) => (window as any).tasks.change({ op: "add", task: { title } }), title);
        return r.ok ? { ok: true, value: r.task.id as number } : { ok: false, said: r.message };
      });
      if (id === null) continue;
      windowTally.added.set(title, false);
      const done = await timed(windowTally, `finishing ${title}`, async () => {
        const r = await page.evaluate((id) => (window as any).tasks.change({ op: "finish", id }), id);
        return r.ok ? { ok: true, value: true } : { ok: false, said: r.message };
      });
      if (done) windowTally.added.set(title, true);
      await pause(pauseMs);
    }
  };

  const connectorTallies = connectors.map((_, n) => tally(`connector ${n + 1}`));
  const connectorWrites = async (n: number) => {
    const c = connectors[n]!;
    const mine = connectorTallies[n]!;
    for (let i = 1; going(); i++) {
      const title = `From connector ${n + 1}, ${i}`;
      const id = await timed(mine, `adding ${title}`, async () => {
        const r = await c.call("add_task", { title });
        return r.isError ? { ok: false, said: r.text } : { ok: true, value: r.data.id as number };
      });
      if (id === null) continue;
      mine.added.set(title, false);
      const line = `Step ${i} of connector ${n + 1}`;
      const wrote = await timed(mine, `a line on ${title}`, async () => {
        const r = await c.call("add_trail_line", { id, text: line });
        return r.isError ? { ok: false, said: r.text } : { ok: true, value: true };
      });
      if (wrote) mine.lines.push(line);
      const done = await timed(mine, `finishing ${title}`, async () => {
        const r = await c.call("finish_task", { id, note: "Done." });
        return r.isError ? { ok: false, said: r.text } : { ok: true, value: true };
      });
      if (done) mine.added.set(title, true);
      // The stand-in client keeps every line it read: let it go, it isn't needed here.
      if (i % 500 === 0) c.stdout.splice(0);
      await pause(pauseMs);
    }
  };

  const cliTally = tally("the command line");
  const cliWrites = async () => {
    for (let i = 1; going(); i++) {
      const title = `From the command line ${i}`;
      const id = await timed(cliTally, `adding ${title}`, async () => {
        const r = await tasksCommand(folder, ["add", title, "--json"]);
        return r.code === 0 ? { ok: true, value: JSON.parse(r.out).id as number } : { ok: false, said: r.err.trim() };
      });
      if (id === null) continue;
      cliTally.added.set(title, false);
      const done = await timed(cliTally, `finishing ${title}`, async () => {
        const r = await tasksCommand(folder, ["done", String(id)]);
        return r.code === 0 ? { ok: true, value: true } : { ok: false, said: r.err.trim() };
      });
      if (done) cliTally.added.set(title, true);
      await pause(pauseMs);
    }
  };

  await Promise.all([windowWrites(), ...connectors.map((_, n) => connectorWrites(n)), cliWrites()]);
  await Promise.all(connectors.map((c) => c.close()));

  // What is in the file, read past the store.
  const db = new DatabaseSync(databaseFile(folder), { timeout: 10_000 });
  const lost: string[] = [];
  let tasksInFile = 0;
  try {
    const status = new Map<string, string[]>();
    for (const row of db.prepare("SELECT title, status FROM tasks").all() as { title: string; status: string }[]) {
      status.set(row.title, [...(status.get(row.title) ?? []), row.status]);
      tasksInFile++;
    }
    const lines = new Set((db.prepare("SELECT text FROM trail WHERE kind = 'note'").all() as { text: string }[]).map((r) => r.text));
    const tallies = [windowTally, ...connectorTallies, cliTally];
    for (const t of tallies) {
      for (const [title, finished] of t.added) {
        const found = status.get(title) ?? [];
        if (found.length !== 1) lost.push(`${t.who}: "${title}" is in the file ${found.length} times`);
        else if (finished && found[0] !== "done") lost.push(`${t.who}: "${title}" was finished, and is ${found[0]}`);
      }
      for (const line of t.lines) if (!lines.has(line)) lost.push(`${t.who}: the line "${line}" is missing`);
    }
    return { seconds, pauseMs, tallies, lost, tasksInFile };
  } finally {
    db.close();
  }
}

/** The run in a few plain lines. */
export function togetherSaid(r: Together): string {
  const all = r.tallies.reduce((sum, t) => sum + t.writes, 0);
  return [
    `${r.seconds} s${r.pauseMs > 0 ? `, a ${r.pauseMs} ms pause after each task` : ", as fast as each can"}, ${all} writes (${Math.round(all / r.seconds)} a second), ${r.tasksInFile} tasks in the file, ${r.lost.length} lost, ${r.tallies.reduce((s, t) => s + t.failed.length, 0)} failed.`,
    ...r.tallies.map((t) => `${t.who}: ${t.writes} writes, slowest ${Math.round(t.slowestMs)} ms.`),
  ].join("\n");
}
