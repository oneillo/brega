// The Tasks tab's five groups, each read on its own (Batch 27, Part A), so
// a long Past due can never leave Today and the later groups empty. The
// window holds as many tasks in all as before (`limit`), shared out between
// the groups (shares: a floor for each, then the rest in list order): each
// group holds its first tasks, in its own order, and says how many it has in
// all, counted here, not from the rows.
//
// This is the window's door, kept off the Store interface like review.ts and
// approve.ts: only the window imports it. Nothing the command line or the
// connector loads can reach this file (tests/b27-groups-door.test.ts walks
// their imports to prove it). It only reads, and only what the caller may
// read: the same filter listTasks uses (open.ts, listQuery), scope and all.
// It opens its own short connection to the store's file, as review.ts does,
// and reads the counts and the rows in one read, so they agree.

import { inScope } from "./access.ts";
import { openDatabase, TASK_SELECT, taskFromRow, waitingTurn } from "./db.ts";
import { TIME_GROUPS, type TimeGroup } from "./groups.ts";
import type { Store } from "./index.ts";
import { GROUP_RANK, IN_GROUP_ORDER, listQuery, rankParams } from "./open.ts";
import type { Actor, Day, Task, TaskId } from "./types.ts";

/** One of the Tasks tab's groups: its first tasks, in order, and how many it has in all. */
export interface TabGroup {
  key: TimeGroup;
  tasks: Task[];
  total: number;
}

export interface TasksTab {
  /** How many open tasks each position of the switch holds (deferred ones only with `showDeferred`). */
  counts: { mine: number; agents: number; all: number };
  /** The five groups in order, for `whose`; none when `whose` is null (only the counts were asked). */
  groups: TabGroup[];
}

/**
 * How many tasks of each group's own the window holds at least, when it has
 * them: an open group shows every task held, and 100 rows (36 px each at
 * least) are more than a tall window shows at once, so an open group is
 * full and scrolls well past it.
 * Five floors are half the window's 1,000, so the other half still goes to
 * the most urgent (shares).
 */
export const GROUP_FLOOR = 100;

/**
 * How many tasks each group holds, of `totals` (in list order: Past due,
 * Today, Tomorrow, Upcoming, No date), when they hold `limit` in all. First
 * each group with tasks gets its floor (GROUP_FLOOR, or less when `limit`
 * can't give every group that much), or all it has if fewer. Then what is
 * left goes in list order: Past due takes all it still has, then Today, and
 * so on. So every group shows, and past due and today are the last to be
 * left out (M-3). Exported for its test.
 */
export function shares(totals: readonly number[], limit: number, floor = GROUP_FLOOR): number[] {
  const withTasks = totals.filter((n) => n > 0).length;
  const each = withTasks === 0 ? 0 : Math.min(floor, Math.floor(limit / withTasks));
  const held = totals.map((n) => Math.min(n, each));
  let left = limit - held.reduce((a, b) => a + b, 0);
  totals.forEach((n, i) => {
    const more = Math.min(n - held[i]!, left);
    held[i] = held[i]! + more;
    left -= more;
  });
  return held;
}

/**
 * The Tasks tab on `day`, as `actor`: open and in-progress tasks not waiting
 * for your OK, deferred ones only with `showDeferred`. The five groups hold
 * at most `limit` tasks together (shares), for the position `whose` of the
 * switch. In a group that has more than it holds, the tasks in `first` (the
 * ones an agent handed back, store.handedBack) are read first, so they are
 * always among those held and the page can show them first (spec: "5 more"
 * never hides one). A group held whole keeps its own order: the page puts
 * them first there.
 */
export function readTasksTab(
  store: Store,
  actor: Actor,
  show: { whose: "mine" | "agents" | "all" | null; showDeferred: boolean },
  day: Day,
  limit: number,
  first: readonly TaskId[] = [],
): TasksTab {
  const { where, whereParams } = listQuery(actor, { status: ["open", "in_progress"], deferred: show.showDeferred, waiting: false }, day);
  const rank = rankParams(day);
  const db = openDatabase(store.file);
  try {
    return waitingTurn(() => {
      db.exec("BEGIN");
      try {
        // Every group's count, yours and agents' apart: one pass over the open tasks.
        const totals = TIME_GROUPS.map(() => ({ mine: 0, agents: 0 }));
        const counted = db
          .prepare(`SELECT ${GROUP_RANK} AS g, t.who IS NULL AS mine, count(*) AS n FROM tasks t WHERE ${where} GROUP BY g, mine`)
          .all(...rank, ...whereParams) as { g: number; mine: number; n: number }[];
        for (const { g, mine, n } of counted) totals[g]![mine ? "mine" : "agents"] += n;
        const mine = totals.reduce((sum, t) => sum + t.mine, 0);
        const agents = totals.reduce((sum, t) => sum + t.agents, 0);
        const counts = { mine, agents, all: mine + agents };

        const whose = show.whose;
        const groups: TabGroup[] = [];
        if (whose !== null) {
          const who = whose === "mine" ? " AND t.who IS NULL" : whose === "agents" ? " AND t.who IS NOT NULL" : "";
          const select = `${TASK_SELECT} WHERE ${where}${who} AND ${GROUP_RANK} = ?`;
          const rows = db.prepare(`${select} ORDER BY ${IN_GROUP_ORDER} LIMIT ?`);
          // The tasks in `first` before the rest, as a JSON list of their IDs.
          const firstThen = first.length > 0 ? db.prepare(`${select} ORDER BY t.id IN (SELECT value FROM json_each(?)) DESC, ${IN_GROUP_ORDER} LIMIT ?`) : null;
          const each = totals.map((t) => (whose === "all" ? t.mine + t.agents : t[whose]));
          const held = shares(each, limit);
          TIME_GROUPS.forEach((key, g) => {
            const read = () =>
              firstThen && held[g]! < each[g]!
                ? firstThen.all(...whereParams, ...rank, g, JSON.stringify(first), held[g]!)
                : rows.all(...whereParams, ...rank, g, held[g]!);
            // An empty group needs no read.
            const tasks = held[g] === 0 ? [] : read().map(taskFromRow).filter((task) => inScope(actor, task));
            groups.push({ key, tasks, total: each[g]! });
          });
        }
        db.exec("COMMIT");
        return { counts, groups };
      } catch (e) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw e;
      }
    });
  } finally {
    db.close();
  }
}
