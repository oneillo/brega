// Who the window is, in one place. Everything the window does, it does as
// you in the window. This file loads without Electron, so said.ts and
// review.ts (which the tests load in plain Node) can import it too.
import type { Actor, TaskId } from "../store/index.ts";

/** You, in the window. */
export const YOU: Actor = { kind: "you", via: "window" };

/** Whether the window sent a task's (or a session's) number: a whole number from 1 up. */
export const isId = (value: unknown): value is TaskId => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
