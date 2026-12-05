// The rule for which group an open task is in is written twice: as code
// (timeGroup in src/store/groups.ts: the command line, the connector, the
// window's drag and notices) and as SQL (GROUP_RANK in src/store/open.ts:
// the window's groups, their counts, and the list order). This test ties the
// two: for every mix of due day and defer day, both give the same group.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { addDays, timeGroup, TIME_GROUPS } from "../src/store/groups.ts";
import { GROUP_RANK, rankParams } from "../src/store/open.ts";

const TODAY = "2026-11-18";
const DAYS = {
  none: null,
  "two days ago": addDays(TODAY, -2),
  yesterday: addDays(TODAY, -1),
  today: TODAY,
  tomorrow: addDays(TODAY, 1),
  "in two days": addDays(TODAY, 2),
  "next month": addDays(TODAY, 30),
} as const;

test("the SQL and timeGroup put every open task in the same group", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE tasks (due_day TEXT, defer_day TEXT)");
  const put = db.prepare("INSERT INTO tasks (due_day, defer_day) VALUES (?, ?)");
  const rankOf = db.prepare(`SELECT ${GROUP_RANK} AS g FROM tasks t`);

  for (const [dueName, due] of Object.entries(DAYS)) {
    for (const [deferName, deferUntil] of Object.entries(DAYS)) {
      for (const status of ["open", "in_progress"] as const) {
        const inCode = timeGroup({ status, due, deferUntil }, TODAY);
        db.exec("DELETE FROM tasks");
        put.run(due, deferUntil);
        const row = rankOf.get(...rankParams(TODAY)) as { g: number };
        assert.equal(
          TIME_GROUPS[row.g],
          inCode,
          `due ${dueName}, deferred to ${deferName}: the SQL (GROUP_RANK in open.ts) and timeGroup (groups.ts) disagree`,
        );
      }
    }
  }
});
