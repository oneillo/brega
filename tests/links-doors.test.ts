// Links in notes (Batch 9, item 8): only the person's click in the window opens one.
// The connector and the command line gain no tool, command or option for
// it; the connector tells agents where to put the file or page a task is
// about; and Help says what a link opens and what it never does.
import test from "node:test";
import assert from "node:assert/strict";
import { run } from "../src/cli/run.ts";
import { INSTRUCTIONS } from "../src/connector/tools.ts";
import { HELP_BODY } from "../src/renderer/help/page.ts";
import { connect } from "./helpers/connector-client.ts";
import { scratchFolder } from "./helpers/scratch.ts";

test("the connector has no tool or argument that opens anything, and tells agents to put the file or page on a line of its own", async (t) => {
  const c = await connect(t, scratchFolder(t));
  const { tools } = (await c.request("tools/list")).result as { tools: { name: string; description: string; inputSchema: { properties: Record<string, { description: string }> } }[] };
  for (const tool of tools) {
    assert.doesNotMatch(tool.name, /open|link|url|browse|launch|show/i, tool.name);
    for (const name of Object.keys(tool.inputSchema.properties)) assert.doesNotMatch(name, /open|link|url|path|app|browser/i, `${tool.name}.${name}`);
  }
  assert.match(INSTRUCTIONS, /put its full path \(starting with \/ or ~\/\) or its https:\/\/ address on a line of its own in the notes/);
  assert.match(INSTRUCTIONS, /when they click it\. No tool opens anything\./);
  for (const name of ["add_task", "change_task"]) {
    const notes = tools.find((tool) => tool.name === name)!.inputSchema.properties.notes!.description;
    assert.match(notes, /on a line of its own, as a full path \(starting with \/ or ~\/\) or an https:\/\/ address/, name);
  }
});

test("the command line has no command that opens a link", async () => {
  const said: string[] = [];
  const io = { out: (line: string) => void said.push(line), err: (line: string) => void said.push(line) };
  for (const words of [["open", "https://example.com/"], ["open-link", "T-1"], ["show", "T-1", "--open"]]) {
    said.length = 0;
    const code = await run(words, { TASKS_DATA_DIR: "/nonexistent-folder-for-a-test" }, io as never);
    assert.notEqual(code, 0, words.join(" "));
  }
  said.length = 0;
  await run(["help"], {}, io as never);
  // Its commands and options: the first word or two of each line.
  const offered = said
    .join("\n")
    .split("\n")
    .map((line) => /^\s+((?:tasks \S+)|--\S+)/.exec(line)?.[1])
    .filter(Boolean);
  assert.ok(offered.length > 10, "the help was read");
  for (const word of offered) assert.doesNotMatch(word!, /open|link|url|browser/i, word);
});

test("Help says what a link opens, what it never opens, and that a waiting task's links are off", () => {
  const text = HELP_BODY.replace(/<[^>]+>/g, "");
  for (const words of [
    "Links in notes",
    "starting with https:// or http://",
    "starting with / or ~/",
    "a Markdown file opens in Corillo",
    "To change the notes, click them anywhere but on a link, or press Return on them.",
    "A link on a line of its own also gets a button at the top of the task, with where it goes beside it.",
    "A link shows the whole address or path it opens. Nothing opens until you click it, and no agent can open one.",
    "never an app, a script, an installer, a folder or a shortcut to another file",
    "A task waiting for your OK has its links off until you approve it.",
  ]) {
    assert.ok(text.includes(words), words);
  }
});
