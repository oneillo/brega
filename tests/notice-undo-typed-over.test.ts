// Batch 12, items 3 and 8 together, once both are merged: the notice that an
// agent changed the title the person was typing in names Command-Z, so it has the
// Undo button too, and pressing it brings back the agent's title, as
// Command-Z does. The window hidden, on a throwaway data folder; the agent is
// the connector, in a session the app started for Writer.
import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "./helpers/connector-client.ts";
import { launchApp } from "./helpers/window.ts";
import { saysWithUndo, undoButton } from "./notice-undo-helpers.ts";
import { CLI, findAndOpen, noticeSays, storeHas, taskIn, TODAY } from "./window-edit-helpers.ts";

test("the notice that Writer changed the title the person typed in has Undo, and it brings back Writer's title", async (t) => {
  let id = 0;
  let token = "";
  const { page, store, folder } = await launchApp(t, {
    prepare: (s) => {
      id = s.addTask(CLI, { title: "Renew the lease", notes: "Call the landlord.", due: TODAY }).id;
      token = s.startSession(CLI, id, "writer").token;
    },
  });
  const agent = await connect(t, folder, { TASKS_SESSION_TOKEN: token });
  await findAndOpen(page, "lease", id);

  const title = page.locator("#detail-fields").getByLabel("Title", { exact: true });
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" for two years");
  const result = await agent.call("change_task", { id, title: "Renew the lease by Friday" });
  assert.equal(result.isError, false, result.text);
  await storeHas(store, id, (x) => x.title === "Renew the lease by Friday", "Writer's change");
  await new Promise((resolve) => setTimeout(resolve, 1_200));

  await page.keyboard.press("Tab");
  await storeHas(store, id, (x) => x.title === "Renew the lease for two years", "the person's title kept");
  assert.ok(await saysWithUndo(page, /^Writer changed the title of "Renew the lease for two years" while you typed\./), "Undo on it");
  await undoButton(page).click();
  await noticeSays(page, 'Undid the change to "Renew the lease by Friday".');
  await storeHas(store, id, (x) => x.title === "Renew the lease by Friday", "Writer's title back");
  assert.equal(taskIn(store, id).notes, "Call the landlord.");
});
