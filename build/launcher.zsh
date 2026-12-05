#!/bin/zsh
# @WHAT@, as it ships inside @APP_NAME@.app. It runs dist/@ENTRY@ on the
# app's own program in Node mode, so it works on a Mac with no Node and no
# Homebrew, and with only /usr/bin and /bin on the PATH. It finds the app
# through links, so it also works linked into ~/.local/bin.
# scripts/package.mjs makes it from build/launcher.zsh.
#
# Exit codes: 0 it worked, 1 no hand-off is due (tasks handoffs-due only),
# 2 anything that went wrong. Node exits 1 when its starting file is broken,
# and 0 when that file is empty, so the few lines of JavaScript below load
# it and turn either into 2, with one plain line on stderr.
emulate -L zsh
here=${0:A:h}
runtime=${here:h:h:h}/MacOS/@APP_NAME@
entry=${here:h}/dist/@ENTRY@

[[ -x $runtime ]] || { print -u2 "Can't find @APP_NAME@'s own program ($runtime). Install @APP_NAME@ again."; exit 2 }
[[ -f $entry && -r $entry ]] || { print -u2 "This command's files are missing or can't be read ($entry). Install @APP_NAME@ again."; exit 2 }

# Node reads these before the lines below run, so a bad one could make it
# exit 1 (which handoffs-due means as "none is due"). The command needs neither.
unset NODE_OPTIONS NODE_PATH
export ELECTRON_RUN_AS_NODE=1
exec $runtime -e '
process.exitCode = 2;
const broken = (error) => {
  const why = String((error && error.message) || error).split("\n")[0];
  process.stderr.write("The files of this command are broken (" + why + "). Install @APP_NAME@ again.\n");
  process.exit(2);
};
process.on("uncaughtException", broken);
process.on("unhandledRejection", broken);
require(process.argv[1]);
// A program that loaded has put in its own catch for what goes wrong later.
if (process.listenerCount("uncaughtException") < 2) broken(new Error("it does nothing"));
process.off("uncaughtException", broken);
process.off("unhandledRejection", broken);
' -- $entry "$@"
