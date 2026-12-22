# Contributing to Brega

Brega is meant to stay small: a to-do app that does one thing. Before you build a feature, open an issue and say what it is for. A fix is always welcome.

## Build and test

You need macOS, Node.js 24 or later from any install, and Apple's command line tools (`xcode-select --install`), whose Swift compiler builds the Reminders helper.

```sh
npm ci
./check
```

`./check` checks the types, builds the app into `dist/` and runs every test. All of it must pass before a change goes in.

The tests use throwaway data folders, stand-ins for the `rex` and `claude` commands, and the real app with its window hidden. Keep it that way: a test never opens your own tasks, starts a real agent, or brings any app to the front. Each test removes what it makes.

`./check` gives each test file a limit of 5 minutes: a file still running then is stopped, with every program still running below it, and fails with a line naming it. To give the files a different limit, set `TASKS_TEST_FILE_LIMIT_SECONDS` to a number of seconds.

Window tests run the build in `dist/`, not `src/`. To run one file by itself with the same limit, use `node --test --import ./tests/helpers/time-limit.ts tests/<file>.test.ts`. Build first with `node scripts/build.mjs`: a window test stops at once if a file in `src/` is newer than the build.

To see the window, build it (`node scripts/build.mjs`) and run `tests/pictures.ts` as its first lines say. It saves a picture of each scene, light and dark.

The environment settings the tests use, such as `TASKS_DATA_DIR` and `TASKS_HIDDEN`, are in `src/test-settings.ts`, and work only in the repo's own build. The app `node scripts/package.mjs` makes takes none of them, so don't use it for a trial run: it opens your real tasks, in a window on your screen. Given a `TASKS_DATA_DIR` that names another folder, it stops with one line instead. Tests of an installed app make a copy that takes them, with `--test-build`. Outside the test runner, that copy's setup and uninstall need all four of `TASKS_APPS_DIR`, `TASKS_BIN_DIR`, `TASKS_CLAUDE` and `TASKS_DATA_DIR`. Read a new test setting only through `src/test-settings.ts`.

## Every change comes with a test

A fix comes with the test that fails without it. A feature comes with tests of what a person sees and what an agent can do. The tests are how a change is reviewed.

## Notes the code points to

Comments and test names cite the author's planning notes: the spec, batch numbers such as "Batch 31", and review IDs such as "B31-R5". Those notes aren't published. The code and its tests are the record of what Brega does.

## Dependencies and licences

Use only open source code under one of these licences: MIT, BSD (2- or 3-clause), Apache-2.0, ISC, zlib, 0BSD, Unlicense, CC0 or BlueOak-1.0.0. The rule covers everything the app ships, dependencies of dependencies included. Check before you add one, and add it to `dependencies.md` with its licence. For anything else, ask in an issue first.

## What must stay true

- **Nothing listens on the network.** The connector talks over stdio inside each session: no port, no socket of its own, no sync.
- **No permission checks are bypassed** for any session the app starts, and the option that would do it is named nowhere: not in code, tests, docs or examples. A test fails if it is.
- **Agents can't rewrite history.** A task's trail only grows, and where a task came from is set once. No function, tool or command changes either.
- **Who is calling is never the caller's word.** It comes from how a session was started. No tool takes it as an argument.
- **Only the person approves,** in the window. The connector and the command line have no way to.
- **Nothing is deleted for good by an agent.** A dropped task can be brought back.
- **No secrets** in the database, files or logs.
- **Words people read are plain and short.** That covers the window, Help, the command line's messages and these files.
