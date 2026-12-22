// The settings only a test or a trial run takes from the environment, and
// the one place they are read. The app people install takes none of them
// (security review, W-10): scripts/build.mjs --shipped, which
// scripts/package.mjs runs, puts test-settings.shipped.ts in this file's
// place, so the code that reads them isn't in that app at all, and nothing
// in the environment can bring it back. This file is what the repo itself
// runs: src/ on Node, dist/ under ./check, the pictures and trial runs, and
// the test copy that scripts/package.mjs --test-build makes.
//
// The two files export the same names. review/batch-41/settings.md lists
// every environment variable Brega reads, these and the ones that stay.

/** Each setting's name in the environment. */
export const TEST_ONLY = {
  /** The data folder, instead of the real one. */
  dataDir: "TASKS_DATA_DIR",
  /** "1" keeps the window off the screen and away from the Mac's focus (src/main/quiet.ts). */
  hidden: "TASKS_HIDDEN",
  /** Stand-ins for the rex, claude and open commands, for launchctl, and for the Reminders helper. */
  rex: "TASKS_REX",
  claude: "TASKS_CLAUDE",
  open: "TASKS_OPEN",
  launchctl: "TASKS_LAUNCHCTL",
  remindersHelper: "TASKS_REMINDERS_HELPER",
  /** The folder of agent files, instead of ~/.claude/agents. Set but empty: none. */
  agents: "TASKS_AGENTS_DIR",
  /** The folder the app is installed in, instead of /Applications. */
  apps: "TASKS_APPS_DIR",
  /** The folder the command is linked into, instead of ~/.local/bin. */
  bin: "TASKS_BIN_DIR",
  /** The rest are read only under the test runner (under-test.ts). Where the test's Corillo is. */
  corillo: "TASKS_CORILLO",
  /** The folder "~/" names in a task's notes. */
  linksHome: "TASKS_LINKS_HOME",
  /** "1" makes the stand-in refuse the quick-add keys, as if another app had them. */
  keysTaken: "TASKS_TEST_KEYS_TAKEN",
  /** A shorter wait for a busy tasks file, in milliseconds. */
  giveUpMs: "TASKS_TEST_GIVE_UP_MS",
  /** The Mac's region. */
  region: "TASKS_TEST_REGION",
  /** The time the window goes by, as "2026-11-18T09:00". */
  now: "TASKS_TEST_NOW",
} as const;

export type TestSetting = keyof typeof TEST_ONLY;

/** Whether this is the app people install, which takes no test setting. */
export const SHIPPED: boolean = false;

/** What the environment says for a test setting, if anything. */
export const testSetting = (env: NodeJS.ProcessEnv, which: TestSetting): string | undefined => env[TEST_ONLY[which]];

/** What a run under the test runner is told when it forgot a setting. `to` says what to set it to. */
export const mustSet = (which: TestSetting, to: string): string => `A test must set ${TEST_ONLY[which]} to ${to}.`;

/** The settings a started session's programs are given, so they use the same places as what started them. */
export function passOn(settings: Partial<Record<TestSetting, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(settings).map(([which, value]) => [TEST_ONLY[which as TestSetting], value]));
}

/** What to do about a data folder sealed when the tasks moved out of it. */
export const SEALED_ADVICE = `Point ${TEST_ONLY.dataDir} at the new folder, or leave it unset.`;
