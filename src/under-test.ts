// Whether this is running under Node's test runner. It is what
// keeps a test off the real tasks, agents and programs: under the runner, a
// place or program a test forgot to set is refused or left out, never looked
// up on this Mac. NODE_TEST_CONTEXT counts when it is set in `env` (what a
// test passes for the app or a command it starts) or in this process's own.
// Every place in the app that asks this question asks it here: none writes
// it out. (The one-time move script, scripts/move-folder.mjs, is plain
// JavaScript and keeps its own copy.)

/** True under the test runner: NODE_TEST_CONTEXT set in `env` or in this process. */
export const underTest = (env: NodeJS.ProcessEnv): boolean => Boolean(env.NODE_TEST_CONTEXT || process.env.NODE_TEST_CONTEXT);
