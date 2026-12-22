// The connector speaks MCP over stdin and stdout: the handshake, the list of
// tools, and staying up whatever arrives. None of this needs a task.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { APP_NAME } from "../src/name.ts";
import { connect, startConnector } from "./helpers/connector-client.ts";
import { scratchFolder } from "./helpers/scratch.ts";

/** The tools agents get: one per thing the spec says they can do, and nothing else. */
const TOOLS = [
  "list_tasks",
  "read_task",
  "add_task",
  "change_task",
  "start_work",
  "add_trail_line",
  "finish_task",
  "drop_task",
  "hand_off",
  "hand_back",
  // Apple Reminders (Batch 34): add, read, and take back within 15 minutes. No completing, no other list.
  "add_reminder",
  "read_reminders",
  "change_reminder",
  "withdraw_reminder",
  // Decisions (Batch 36): ask, list, read, replace or confirm, withdraw or close. No answering.
  "ask_decision",
  "list_decisions",
  "read_decision",
  "change_decision",
  "close_decision",
  // Batch 37: the person's answer, recorded by a session they opened.
  "answer_decision",
];

/** The long dash kept out of anything a person or an agent reads. */
const LONG_DASH = String.fromCharCode(0x2014);

test("the handshake: protocol version, name, plain instructions", async (t) => {
  const c = startConnector(t, scratchFolder(t));
  const asked = await c.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } });
  assert.equal(asked.result.protocolVersion, "2025-06-18", "a version it speaks is answered with that version");
  assert.equal(asked.result.serverInfo.name, APP_NAME);
  const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, "..", "package.json"), "utf8"));
  assert.equal(asked.result.serverInfo.version, pkg.version, "the connector gives the app's own version");
  assert.deepEqual(asked.result.capabilities, { tools: { listChanged: false } });
  const words: string = asked.result.instructions;
  assert.match(words, /T-1, T-2/);
  // An agent once told the person only "T-43", which they couldn't place (feedback 2026-11-22).
  assert.match(words, /name it by its title first, then its id/);
  assert.match(words, /trail with who made it/);
  assert.match(words, /past_due, today, tomorrow, upcoming or no_date/);
  assert.doesNotMatch(words, /project|inbox|"when"/i);
  assert.ok(!words.includes(LONG_DASH), "no long dashes");

  const unknown = await c.request("initialize", { protocolVersion: "1999-01-01", capabilities: {} });
  assert.equal(unknown.result.protocolVersion, "2025-11-25", "a version it doesn't speak gets its latest");
  c.notify("notifications/initialized");
  assert.deepEqual((await c.request("ping")).result, {});
});

test("tools/list gives exactly the agents' tools, each refusing arguments it doesn't name", async (t) => {
  const c = await connect(t, scratchFolder(t));
  const { tools } = (await c.request("tools/list")).result;
  assert.deepEqual(tools.map((tool: { name: string }) => tool.name).sort(), [...TOOLS].sort());
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
    assert.ok(tool.description.length > 20, `${tool.name} has a description`);
    for (const [name, prop] of Object.entries(tool.inputSchema.properties as Record<string, { description: string }>)) {
      assert.ok(prop.description, `${tool.name}.${name} has a description`);
    }
    assert.ok(!JSON.stringify(tool).includes(LONG_DASH), "no long dashes");
  }
  // None for what agents can't do, and none takes who is calling.
  const names = tools.map((tool: { name: string }) => tool.name).join(" ");
  assert.doesNotMatch(names, /delete|remove|approve|restore|origin|edit_trail|look|review|clear|move|order|position/);
  const allArgs = tools.flatMap((tool: { inputSchema: { properties: object } }) => Object.keys(tool.inputSchema.properties));
  for (const word of [
    "actor", "by", "session", "token", "attended", "origin", "waitingForOk", "approved",
    "toReview", "to_review", "looked", "finishedBy", "finished_by", "position", "before", "project", "when",
  ]) {
    assert.ok(!allArgs.includes(word), `no tool takes "${word}"`);
  }
  // Nothing an agent reads mentions projects, an inbox or "when".
  const words = `${(await c.request("tools/list")).result.tools.map((x: unknown) => JSON.stringify(x)).join(" ")}`;
  assert.doesNotMatch(words, /project|inbox|"when"/i);
});

test("a tool that isn't there is a protocol error, restoring included", async (t) => {
  const c = await connect(t, scratchFolder(t));
  for (const name of ["restore_task", "delete_task", "approve_task", ""]) {
    const answer = await c.request("tools/call", { name, arguments: { id: 1 } });
    assert.equal(answer.error?.code, -32602, name);
  }
});

test("unknown methods get the standard error, so newer clients fall back to the handshake", async (t) => {
  const c = startConnector(t, scratchFolder(t));
  const discover = await c.request("server/discover", { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } });
  assert.equal(discover.error?.code, -32601);
  assert.equal((await c.request("resources/list")).error?.code, -32601);
  // It still works after.
  assert.ok((await c.request("initialize", { protocolVersion: "2025-11-25", capabilities: {} })).result);
});

test("malformed input gets an error and the connector keeps going", async (t) => {
  const c = await connect(t, scratchFolder(t));
  c.send("this is not json");
  assert.equal(((await c.nextLoose()) as { error: { code: number } }).error.code, -32700);
  c.send(`{"jsonrpc":"2.0","id":`);
  assert.equal(((await c.nextLoose()) as { error: { code: number } }).error.code, -32700);
  c.send(`[1,2]`);
  const batch = (await c.nextLoose()) as { error: { code: number } }[];
  assert.deepEqual(batch.map((m) => m.error.code), [-32600, -32600]);
  c.send(`{"id":9,"method":"ping"}`);
  assert.equal(((await c.nextLoose()) as { error: { code: number } }).error.code, -32600, "no jsonrpc: 2.0");
  c.send(`"just a string"`);
  assert.equal(((await c.nextLoose()) as { error: { code: number } }).error.code, -32600);
  c.send("");
  c.send("   ");
  // Notifications and responses to us get no answer.
  c.notify("notifications/cancelled", { requestId: 42 });
  c.send(`{"jsonrpc":"2.0","id":77,"result":{}}`);
  // Arguments that aren't an object are a refusal, not a crash.
  const odd = await c.request("tools/call", { name: "read_task", arguments: "T-1" });
  assert.equal(odd.result.isError, true);
  assert.deepEqual((await c.request("ping")).result, {}, "still answering");
  // A batch of requests is answered as a batch.
  c.send(JSON.stringify([{ jsonrpc: "2.0", id: "a", method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }]));
  const answers = (await c.nextLoose()) as { id: string; result: object }[];
  assert.deepEqual(answers, [{ jsonrpc: "2.0", id: "a", result: {} }]);
  // Every line on stdout is a JSON-RPC message.
  for (const line of c.stdout) assert.doesNotThrow(() => JSON.parse(line));
  const { code } = await c.close();
  assert.equal(code, 0);
});

test("nothing the connector loads can approve, restore or move a task, or say the person has looked", () => {
  // Every file it loads, followed through its relative imports.
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of readFileSync(file, "utf8").matchAll(/(?:from|import)\s*\(?\s*"(\.{1,2}\/[^"]+)"/g)) {
      visit(resolve(dirname(file), m[1]!));
    }
  };
  const root = resolve(import.meta.dirname, "..", "src");
  visit(join(root, "connector", "main.ts"));
  assert.ok(seen.has(join(root, "store", "index.ts")), "the walk follows imports");
  assert.ok(!seen.has(join(root, "store", "approve.ts")), "approving is the window's door only");
  assert.ok(!seen.has(join(root, "store", "review.ts")), "saying the person has looked is the window's door only");
  for (const file of seen) {
    if (!file.includes(`${join(root, "connector")}`)) continue;
    const code = readFileSync(file, "utf8");
    assert.doesNotMatch(code, /restoreTask|approve\w*\(|endSession|startSession|moveTask|markLooked|clearAllLooked/, `${file} calls nothing an agent may not do`);
  }
});

test("it ends when the session closes its stdin, and makes no database until a tool needs one", async (t) => {
  const data = scratchFolder(t);
  const c = await connect(t, data);
  await c.request("tools/list");
  const { code } = await c.close();
  assert.equal(code, 0);
  assert.equal(existsSync(`${data}/tasks.db`), false);
});
