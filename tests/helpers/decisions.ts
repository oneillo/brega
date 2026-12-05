// Decisions for the Decisions tab's tests (Batch 36), put in as an agent
// session puts them: through the store's own door (askDecision), with who
// asked and whether anyone watched as the connector works them out.
import { HANDOFF_STARTER } from "../../src/launch/handoffs.ts";
import { askDecision } from "../../src/store/decisions.ts";
import { openStore, type Actor, type Decision, type NewDecision, type Store } from "../../src/store/index.ts";

const YOU: Actor = { kind: "you", via: "window" };
const OWN: Actor = { kind: "own session", via: "connector" };

/** A whole decision, as an agent asks it: two options, the first its pick. */
export function asking(name: string, question: string, more: Partial<NewDecision> = {}): NewDecision {
  return {
    name,
    question,
    reason: "spends_money",
    reasonWhy: "It is $420 from the home budget.",
    whatWaits: "Ordering the cable trays.",
    options: [
      { name: "Buy it now", means: "The same desk, on sale until Sunday.", changes: "December's budget is used up." },
      { name: "Wait for January", means: "Likely $80 less.", changes: "The room stays half set up." },
    ],
    pick: 0,
    pickWhy: "The sale ends Sunday.",
    ...more,
  };
}

let keys = 0;
/** The connector's key for a session Brega didn't start: one per connector process (P- and 32 hex digits). */
export const ownKey = () => `P-${(++keys).toString(16).padStart(32, "0")}`;

/** A decision's words without its name and task, as change_decision replaces them. */
export function wordsOf(d: NewDecision): Omit<NewDecision, "name" | "task"> {
  const { name: _name, task: _task, ...words } = d;
  return words;
}

/** Ask as a session would, at `at` (the store's clock then), in the store's file. */
export function ask(store: Store, input: NewDecision, at: Date = new Date(), actor: Actor = OWN, key = ownKey(), nobodyWatching = false): Decision {
  const then = openStore(store.file, { now: () => at });
  try {
    return askDecision(then, actor, key, nobodyWatching, input).decision;
  } finally {
    then.close();
  }
}

/** A hand-off nobody watched, by Trainer: its actor and key, as the connector works them out. */
export function handOff(store: Store, agent = "trainer"): { actor: Actor; key: string } {
  const task = store.addTask(YOU, { title: "Plan the training block" });
  store.handOff(YOU, task.id, agent);
  const { session } = store.startSession(HANDOFF_STARTER, task.id, agent, { handoff: true });
  return { actor: { kind: "started session", via: "connector", session }, key: `S-${session.id}` };
}
