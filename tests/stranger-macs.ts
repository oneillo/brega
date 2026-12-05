// Made-up homes for the stranger tests (Batch 14, item 3), each in a
// throwaway folder the test gives: one laid out like the owner's Mac (a
// workspace with the heartbeat in its tools folder, its timer as the
// heartbeat's installer writes it, its hand-offs job, a work-folder file
// naming the workspace), and one with none of the owner's tools. Nothing
// here reads the owner's own files.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { COMMAND } from "../src/name.ts";
import { IN_GIT_MODULES, INSIDE, INSTALLED_APP, SECRETS, TAKEN_AWAY } from "../src/launch/guard.ts";
import { WORK_FOLDER_FILE } from "../src/launch/setup.ts";

/** A made-up name for the workspace folder in a home laid out like the owner's. */
export const WORKSPACE = "work";

/** A launchd job's file for the heartbeat, as its installer writes it (JSON made into XML by plutil). */
export function heartbeatTimer(home: string, label: string, heartbeat: string, binary = false): string {
  const file = join(home, "Library", "LaunchAgents", `${label}.plist`);
  mkdirSync(dirname(file), { recursive: true });
  const job = {
    Label: label,
    ProgramArguments: ["/bin/zsh", "-f", `${heartbeat}/app/bin/heartbeat`, "tick"],
    EnvironmentVariables: { HEARTBEAT_NOW: "", HEARTBEAT_HOME: heartbeat, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
    StartInterval: 1800,
    RunAtLoad: true,
    AbandonProcessGroup: true,
    StandardOutPath: "/dev/null",
    StandardErrorPath: "/dev/null",
    HeartbeatHome: heartbeat,
  };
  execFileSync("/usr/bin/plutil", ["-convert", binary ? "binary1" : "xml1", "-o", file, "-"], { input: JSON.stringify(job) });
  return file;
}

/** A made-up hand-offs job, in the form a heartbeat reads: settings between two --- lines, its check running `tasks start-handoffs`. */
export const HANDOFFS_JOB = `---\nwhen: every 30m\nagent: none\ncheck: ~/.local/bin/${COMMAND} start-handoffs\ntimeout: 5m\nenabled: yes\n---\nStarts the hand-offs that are due.\n`;

/** A heartbeat's home with its program and, if asked, a hand-offs job. */
export function heartbeatHome(folder: string, withJob: boolean): void {
  mkdirSync(join(folder, "app", "bin"), { recursive: true });
  writeFileSync(join(folder, "app", "bin", "heartbeat"), "#!/bin/zsh\n");
  chmodSync(join(folder, "app", "bin", "heartbeat"), 0o755);
  mkdirSync(join(folder, "jobs"), { recursive: true });
  if (withJob) writeFileSync(join(folder, "jobs", "tasks-handoffs.md"), HANDOFFS_JOB);
}

export interface MadeUpMac {
  home: string;
  data: string;
  heartbeat: string | null;
}

/** A made-up home laid out like the owner's: a workspace, the heartbeat in its tools folder with its timer and hand-offs job, and a work-folder file naming the workspace. */
export function likeOwners(root: string): MadeUpMac {
  const home = join(root, "home");
  const data = join(home, "Library", "Application Support", "brega-data");
  const heartbeat = join(home, WORKSPACE, "tools", "heartbeat");
  mkdirSync(join(home, WORKSPACE, "tools", "scripts"), { recursive: true });
  mkdirSync(data, { recursive: true });
  heartbeatHome(heartbeat, true);
  heartbeatTimer(home, "com.someone.heartbeat", heartbeat);
  // Another job of the owner's, not the heartbeat's: left alone.
  const other = join(home, "Library", "LaunchAgents", "com.someone.backup.plist");
  execFileSync("/usr/bin/plutil", ["-convert", "xml1", "-o", other, "-"], { input: JSON.stringify({ Label: "com.someone.backup", ProgramArguments: ["/bin/zsh", join(home, WORKSPACE, "tools", "scripts", "backup.sh")] }) });
  writeFileSync(join(data, WORK_FOLDER_FILE), `~/${WORKSPACE}\n`);
  return { home, data, heartbeat };
}

/** A made-up home with none of the owner's tools: no workspace, no heartbeat, no work-folder file. */
export function stranger(root: string): MadeUpMac {
  const home = join(root, "home");
  const data = join(home, "Library", "Application Support", "brega-data");
  mkdirSync(data, { recursive: true });
  return { home, data, heartbeat: null };
}

/**
 * The guard as it was before Batch 14, kept here to compare with: the
 * heartbeat's home and the tools folder were fixed places in the owner's workspace,
 * refused on every Mac. The rest of the rules are today's (Batch 39 added a
 * submodule's hooks and settings, IN_GIT_MODULES).
 */
export function guardBefore(dataFolder: string, where: { work: string; home: string }) {
  const places = (path: string) => {
    const folder = normalize(path).replace(/\/+$/, "");
    const found = [folder];
    try {
      const real = realpathSync(folder);
      if (real !== folder) found.push(real);
    } catch {
      // Not made yet.
    }
    return found;
  };
  const IN_HOME = [join(WORKSPACE, "tools", "heartbeat"), join(WORKSPACE, "tools"), ".claude", ".claude.json", join("Library", "LaunchAgents"), ".local"];
  const data = places(dataFolder);
  const home = places(where.home);
  const work = places(where.work);
  const whole = [...new Set([...IN_HOME.flatMap((p) => home.flatMap((h) => places(join(h, p)))), ...places(INSTALLED_APP)])];
  const named = [...new Set([...home.flatMap((h) => INSIDE.map((n) => join(h, n))), ...work.flatMap((w) => [...INSIDE, ...IN_GIT_MODULES].flatMap((n) => [join(w, n), `${w}/**/${n}`]))])];
  const secrets = [...new Set(SECRETS.flatMap((p) => home.flatMap((h) => places(join(h, p)))))];
  const writes = [...new Set([...data, ...whole, ...named])];
  return {
    disableClaudeAiConnectors: true,
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: false,
      network: { allowAllUnixSockets: false },
      filesystem: { denyRead: [...data, ...secrets], denyWrite: [...writes, ...named.map((p) => `${p}/**`)] },
    },
    permissions: {
      deny: [
        ...data.map((folder) => `Read(/${folder}/**)`),
        ...secrets.flatMap((p) => [`Read(/${p})`, `Read(/${p}/**)`]),
        ...writes.flatMap((p) => [`Edit(/${p})`, `Edit(/${p}/**)`]),
        `Bash(${COMMAND})`,
        `Bash(${COMMAND} *)`,
        ...TAKEN_AWAY,
      ],
    },
  };
}

/** The work folder as it was before Batch 14: the workspace if it is there, else the home folder. */
export function workFolderBefore(home: string): string {
  try {
    if (statSync(join(home, WORKSPACE)).isDirectory()) return join(home, WORKSPACE);
  } catch {
    // Not there.
  }
  return home;
}
