// B23-5: a Start that didn't work says the same plain line whatever the
// task's title holds. A title with a quote and a colon in it (`"no": the
// venue`) used to cut the window's line short, or make "Rex" in the title
// read as the reason. With stand-ins for rex and claude and a throwaway
// data folder.
import test from "node:test";
import assert from "node:assert/strict";
import { startAnswers } from "../src/main/start.ts";
import { failedStartWords } from "../src/renderer/start/state.ts";
import { standIns } from "./helpers/launch-standins.ts";
import { scratchStore, window } from "./helpers/store-setup.ts";

const TITLES = ["Call the bank", 'Read "Dune"', 'Tell Sam "no": the venue is booked', 'Reply "yes": Rex is fine. Done'];

test('B23-5: a failed Start says the same line for any title, "no": and "Rex" in it included', async (t) => {
  const stand = standIns(t);
  const { store, folder } = scratchStore(t);
  const answers = startAnswers(store, { ...process.env, ...stand.handoffEnv(folder), TASKS_DATA_DIR: folder });
  stand.rexMode({ fail: ["new"] });
  for (const title of TITLES) {
    const { id } = store.addTask(window, { title });
    const noAgent = await answers.start(id, "researcher");
    assert.equal(noAgent.ok, false);
    assert.equal(failedStartWords("Researcher", noAgent.ok ? "" : noAgent.message), "Researcher didn't start: there is no agent called Researcher on this Mac.", title);
    const noTab = await answers.start(id, "writer");
    assert.equal(noTab.ok, false);
    assert.equal(failedStartWords("Writer", noTab.ok ? "" : noTab.message), "Writer didn't start: Rex couldn't open a tab for it. Try again.", title);
  }
  assert.equal(stand.claudeCalls().length, 0, "nothing was started");
});
