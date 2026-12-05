// A stand-in for the Mac's launchctl and a made-up home folder, for Brega's
// own scheduler (Batch 38). No test ever runs the real launchctl or touches
// the real ~/Library/LaunchAgents: the app and the commands are pointed at
// these through TASKS_LAUNCHCTL and HOME.
//
// The stand-in answers the three subcommands Brega uses the way the real one
// does, from its own help and from what it said, read on this Mac for a label
// it doesn't have (2026-12-04): `launchctl bootout gui/501/<label>` printed
// "Boot-out failed: 3: No such process" and exited 3; `launchctl print
// gui/501/<label>` printed 'Could not find service "<label>" in domain for
// user gui: 501' and exited 113. It keeps the labels it has loaded in a file
// of its own, and records each call.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { appParts } from "../../src/install/places.ts";
import { APP_NAME } from "../../src/name.ts";
import { scratchFolder } from "./scratch.ts";

export interface LaunchctlStandIn {
  /** The made-up home folder: its Library/LaunchAgents is where the launch agent goes. */
  home: string;
  /** Its LaunchAgents folder. */
  agents: string;
  /** The folder with the stand-in launchctl and sleep, to put first on a PATH. */
  bin: string;
  launchctl: string;
  /** HOME and TASKS_LAUNCHCTL for the app or a command. */
  env: Record<string, string>;
  /** Each call's arguments, launchctl's and sleep's, in order: ["launchctl", ...args]. */
  calls(): string[][];
  /** The labels it has loaded now. */
  loaded(): string[];
  /**
   * Make its next bootstraps fail, or bootouts fail with an error that isn't
   * "not loaded". "bootstrap-loaded": a bootstrap that loads the job, then
   * fails all the same (as one stopped at its time limit can).
   */
  failing(what: "bootstrap" | "bootstrap-loaded" | "bootout" | null): void;
  /** Load a label as launchd would, with no file (one whose file was removed by hand). */
  load(label: string): void;
}

export function launchctlStandIn(t: TestContext): LaunchctlStandIn {
  const root = scratchFolder(t);
  const home = join(root, "home");
  const agents = join(home, "Library", "LaunchAgents");
  const bin = join(root, "bin");
  mkdirSync(home, { recursive: true });
  mkdirSync(bin);
  const calls = join(root, "calls");
  const loaded = join(root, "loaded");
  const failing = join(root, "failing");
  writeFileSync(loaded, "");
  const launchctl = join(bin, "launchctl");
  writeFileSync(
    launchctl,
    `#!/bin/sh
printf 'launchctl' >> '${calls}'
for a in "$@"; do printf '\\t%s' "$a" >> '${calls}'; done
printf '\\n' >> '${calls}'
fail=$(cat '${failing}' 2>/dev/null)
case "$1" in
bootstrap)
  if [ "$fail" = bootstrap ]; then echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; fi
  label=$(basename "$3" .plist)
  if grep -qx "$label" '${loaded}'; then echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; fi
  echo "$label" >> '${loaded}'
  if [ "$fail" = bootstrap-loaded ]; then echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; fi
  exit 0 ;;
bootout)
  if [ "$fail" = bootout ]; then echo "Boot-out failed: 1: Operation not permitted" >&2; exit 1; fi
  label=\${2##*/}
  if grep -qx "$label" '${loaded}'; then grep -vx "$label" '${loaded}' > '${loaded}.new'; mv '${loaded}.new' '${loaded}'; exit 0; fi
  echo "Boot-out failed: 3: No such process" >&2; exit 3 ;;
print)
  label=\${2##*/}
  if grep -qx "$label" '${loaded}'; then echo "$2 = {"; echo "}"; exit 0; fi
  echo "Bad request." >&2; echo "Could not find service \\"$label\\" in domain for user gui: $(id -u)" >&2; exit 113 ;;
esac
echo "Unrecognized subcommand: $1" >&2; exit 64
`,
  );
  chmodSync(launchctl, 0o755);
  // The launch agent's lines wait a minute for an app that is gone: here, not at all.
  writeFileSync(join(bin, "sleep"), `#!/bin/sh\nprintf 'sleep\\t%s\\n' "$1" >> '${calls}'\n`);
  chmodSync(join(bin, "sleep"), 0o755);
  return {
    home,
    agents,
    bin,
    launchctl,
    env: { HOME: home, TASKS_LAUNCHCTL: launchctl },
    calls: () =>
      existsSync(calls)
        ? readFileSync(calls, "utf8")
            .split("\n")
            .filter(Boolean)
            .map((line) => line.split("\t"))
        : [],
    loaded: () => readFileSync(loaded, "utf8").split("\n").filter(Boolean),
    failing: (what) => writeFileSync(failing, what ?? ""),
    load: (label) => writeFileSync(loaded, `${label}\n`, { flag: "a" }),
  };
}

/** A made-up installed app with only its `tasks` launcher, which records how it was run. Returns the Applications folder and the launcher. */
export function madeUpApp(t: TestContext, record?: string): { apps: string; command: string } {
  const apps = scratchFolder(t);
  const command = appParts(join(apps, `${APP_NAME}.app`)).command;
  mkdirSync(join(command, ".."), { recursive: true });
  const out = record ?? join(apps, "ran");
  writeFileSync(command, `#!/bin/sh\nprintf '%s %s\\n' "$*" "$TASKS_OWN_SCHEDULER" >> '${out}'\n`);
  chmodSync(command, 0o755);
  return { apps, command };
}
