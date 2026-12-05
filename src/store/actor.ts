// Who is calling, worked out from how the program was started, for the two
// doors that agents can reach: the connector and the command line.
//
// The app puts a session's token in the environment of the session it starts
// (SESSION_TOKEN_ENV). The connector and the command line inherit it and look
// it up. No tool argument or flag takes part, so an agent can't name itself
// anything else. A session with no token is one you started yourself.
// At the command line, no token means you at your terminal, unless the
// shell is one Claude Code runs (it sets AGENT_MARK_ENV): then it is an agent
// in a session the person started, with the same limits as through the connector.
// If whatever started that session marked it as one nobody watches
// (NOBODY_WATCHING_ENV, any value, as the connector reads it), its writes at
// the command line are kept as one nobody watched, as the connector keeps them
// (B39-1): a change fences Start, and its own words put the line above Start.
//
// What this can't stop: an agent with a shell can clear its own environment
// (the token and the mark) before running the command line, and be taken for
// you there. The guard for unattended runs is their permissions, set by
// whoever starts them (Batch 3): see src/launch/guard.ts.

import type { Store } from "./index.ts";
import { AGENT_MARK_ENV, NOBODY_WATCHING_ENV, SESSION_TOKEN_ENV, StoreError, type Actor } from "./types.ts";

/**
 * The actor for a program reached through `via`. A token that matches no
 * record is refused rather than guessed at: it means the session was started
 * against another database, or the token was made up. So is the token of a
 * session that has ended (something it left running, say).
 */
export function actorFromEnvironment(store: Store, via: "connector" | "command line", env: NodeJS.ProcessEnv = process.env): Actor {
  const token = env[SESSION_TOKEN_ENV];
  if (token) {
    const session = store.sessionByToken(token);
    if (!session) {
      throw new StoreError("not_allowed", "This session's token doesn't match any session the app started, so it can't use your tasks.");
    }
    if (session.endedAt !== null) throw new StoreError("not_allowed", "This session has ended, so it can't change your tasks any more.");
    return { kind: "started session", via, session };
  }
  if (via === "connector") return { kind: "own session", via };
  if (env[AGENT_MARK_ENV]) return env[NOBODY_WATCHING_ENV] !== undefined ? { kind: "own session", via, marked: true } : { kind: "own session", via };
  return { kind: "you", via: "command line" };
}
