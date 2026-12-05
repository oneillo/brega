// The long run's short form, in ./check (roadmap Batch 6, item 3): six weeks
// of use rehearsed (long-run-rehearsal.ts), from Feb 15 to Mar 31, 2027,
// across the clocks going forward on Mar 14, a month's end on the 28th and
// the 31st after it, a yearly Feb 29, and two weeks away. Then the window,
// three connectors and the command line write together for a few seconds.
// The full year, the big store and a whole minute of writers are
// long-run-year.ts, a command of its own (`npm run long-run`).
import "./long-run-clock.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { rehearsalTests } from "./long-run-rehearsal.ts";
import { togetherSaid, writeTogether } from "./long-run-writers.ts";

rehearsalTests({ from: "2027-02-15", days: 45, addsPerDay: 4, away: { from: 18, days: 16 }, burstEvery: 9 }, ["2027-03-14"]);

test("the window, three connectors and the command line write together for 5 seconds: no write is lost, none fails", async (t) => {
  const run = await writeTogether(t, 5, 20);
  t.diagnostic(togetherSaid(run));
  assert.deepEqual(run.tallies.flatMap((x) => x.failed), []);
  assert.deepEqual(run.lost, []);
  for (const x of run.tallies) assert.ok(x.writes > 0, `${x.who} wrote`);
});
