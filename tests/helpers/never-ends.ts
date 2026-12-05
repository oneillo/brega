// A planted test file that never ends, for tests/test-time-limit.test.ts only.
// Its name doesn't end in .test.ts, so ./check never runs it by itself. It
// starts a plain program, as a stand-in does, and with PLANTED_APP set, the
// app's hidden window too, as a window test does. It writes the numbers of the
// processes it started to the file PLANTED_PIDS names, with where the app
// keeps its one-copy lock's socket (Chromium puts it in a scoped_dir folder of
// the system temp folder), then waits forever.
//
// It doesn't import the time limit itself: it gets it the way a real test file
// does, from ./check's --import, or, with the app, from tests/helpers/window.ts.
import test from "node:test";
import { spawn } from "node:child_process";
import { readlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { descendantsOf } from "./processes.ts";

test("waits forever", async (t) => {
  const sleep = spawn("/bin/sleep", ["600"], { stdio: "ignore" }).pid!;
  let app: number | null = null;
  let socket: string | null = null;
  if (process.env.PLANTED_APP) {
    const { launchApp } = await import("./window.ts");
    const running = await launchApp(t);
    app = running.app.process().pid!;
    // The app's data folder holds a link to it (src/main/main.ts puts Electron's own folder in "app").
    socket = readlinkSync(join(running.folder, "app", "SingletonSocket"));
  }
  writeFileSync(process.env.PLANTED_PIDS!, JSON.stringify({ sleep, app, socket, all: descendantsOf(process.pid) }));
  await new Promise(() => undefined);
});
