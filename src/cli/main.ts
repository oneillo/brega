// The tasks command's starting point (bin/tasks runs it).
//
// Exit 1 means "no hand-off is due" to the heartbeat, so nothing that goes
// wrong may ever end in 1. Node itself exits 1 when code fails to load or
// throws where nobody catches it. So the exit code starts at 2, a stray
// error exits 2, and the rest of the code is loaded here, where a failure
// to load it is caught too.

const FAILED = 2;

const fail = (error: unknown) => {
  // The reader stopped listening (as in "tasks list | head -1"): that's fine.
  if ((error as { code?: unknown } | null)?.code === "EPIPE") process.exit();
  const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
  process.stderr.write(`Something went wrong: ${message}\n`);
  process.exit(FAILED);
};

process.exitCode = FAILED;
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);

import("./run.ts")
  .then(({ run }) =>
    run(process.argv.slice(2), process.env, {
      out: (text) => process.stdout.write(text + "\n"),
      err: (text) => process.stderr.write(text + "\n"),
    }),
  )
  .then((code) => {
    process.exitCode = code;
  }, fail);
