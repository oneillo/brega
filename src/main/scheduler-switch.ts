// The hand-offs row in Settings (Batch 38; the window is src/main/settings.ts):
// who starts hand-offs on this Mac, and the switch for Brega's own scheduler
// (src/launch/own-scheduler.ts). Nothing of Electron's here, so the tests
// can call it whole.
//
// This is the only way Brega's own scheduler is turned on. The connector,
// the command line and the sessions Brega starts have none: it is a program
// that runs as the person every 30 minutes, so, like the guard's fence
// round ~/Library/LaunchAgents, only the person's click in this window writes
// it. The page's bridge sends the switch only while the person's click or key
// press is in effect (src/preload/settings.ts); here only on or off is read
// from it, and the app's path and every place come from the main process, never
// from the environment in the installed app (own-scheduler.ts, ownPlaces).
import { OwnSchedulerError, ownAppCommand, ownOn, schedulerState, turnOff, turnOn } from "../launch/own-scheduler.ts";
import { handoffsHeld } from "../launch/scheduler.ts";
import { schedulerRefused, type SchedulerShown } from "../window/settings.ts";

/** What the main process's handlers get from Electron: only where the call came from is read. */
export interface Caller {
  senderFrame?: { url?: string } | null;
}

/**
 * The row as it is now, with `message` under it, and what the last check
 * couldn't do (a fixed code from its note, B39-3), while something starts them.
 */
export function schedulerShown(env: NodeJS.ProcessEnv, data: string | null, message: string | null = null): SchedulerShown {
  const state = schedulerState(env, ownAppCommand(env), data);
  const on = state === "own" || state === "aside";
  const held = data === null || state === "none" || state === "no-app" ? null : handoffsHeld(data);
  return { state, on, canSwitch: on || state === "none" || state === "other", message, held };
}

/** One plain reason from what was thrown. */
function said(error: unknown): string {
  if (error instanceof OwnSchedulerError) return error.message.replace(/\.$/, "");
  const e = (error ?? {}) as { message?: unknown };
  return String(typeof e.message === "string" ? e.message : error).split("\n")[0]!.replace(/\.$/, "") || "an unknown error";
}

/**
 * Switch Brega's own scheduler on or off. `on` must be a boolean; anything
 * else changes nothing. Turning on while it is on, or off while it is off,
 * changes nothing.
 */
export function switchScheduler(env: NodeJS.ProcessEnv, data: string | null, on: unknown): SchedulerShown {
  if (typeof on !== "boolean") return schedulerShown(env, data);
  try {
    if (on && !ownOn(env)) {
      const now = schedulerShown(env, data);
      if (!now.canSwitch) return now;
      turnOn(env, ownAppCommand(env));
    } else if (!on) {
      turnOff(env);
    }
  } catch (error) {
    return schedulerShown(env, data, schedulerRefused(on, said(error)));
  }
  return schedulerShown(env, data);
}

/**
 * The row's two answers. `isOurs` says whether a call came from the
 * Settings page. Each runs to its end before the next is answered (launchctl
 * is run and waited for), so two switches never overlap.
 */
export function schedulerAnswers(isOurs: (caller: Caller) => boolean, env: () => NodeJS.ProcessEnv, data: () => string | null) {
  const ours = (caller: Caller) => {
    if (!isOurs(caller)) throw new Error("Not the app's own Settings window.");
  };
  return {
    scheduler(caller: Caller): SchedulerShown {
      ours(caller);
      return schedulerShown(env(), data());
    },
    switchScheduler(caller: Caller, on: unknown): SchedulerShown {
      ours(caller);
      return switchScheduler(env(), data(), on);
    },
  };
}
