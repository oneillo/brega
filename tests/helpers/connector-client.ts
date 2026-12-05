// A stand-in for the agent tool (Claude Code, say): it starts the connector
// as a child program, as a session would, and talks to it over stdin and
// stdout. The connector always gets a scratch data folder.

import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import { databaseFile, openStore, STATUSES, type Store } from "../../src/store/index.ts";
import { childEnv } from "./scratch.ts";
import { window as YOU } from "./store-setup.ts";

/** The person, in the window: how a test makes tasks and starts sessions, as the app will. */
export { YOU };

/** The store in a scratch data folder, opened by the test itself to set up and look, closed after. */
export function openTestStore(t: TestContext, dataDir: string): Store {
  const store = openStore(databaseFile(dataDir));
  t.after(() => store.close());
  return store;
}

/** Every task (deferred ones too) and every trail line, to show that a refused call changed nothing. */
export function snapshot(store: Store): string {
  const tasks = store.listTasks(YOU, { status: [...STATUSES], deferred: true, limit: 10_000 });
  return JSON.stringify(tasks.map((task) => ({ task, trail: store.trail(YOU, task.id) })));
}

const MAIN = join(import.meta.dirname, "..", "..", "src", "connector", "main.ts");
const WAIT_MS = 15_000;

export interface RpcMessage {
  jsonrpc: "2.0";
  id?: string | number | null;
  result?: any;
  error?: { code: number; message: string };
}

export interface ToolResult {
  isError: boolean;
  text: string;
  /** The JSON after the summary line, for a result that isn't an error. Undefined when what follows is plain text (a decision's block). */
  data: any;
}

export interface Connector {
  /** Send a request and wait for its answer. */
  request(method: string, params?: unknown): Promise<RpcMessage>;
  /** Send a notification: nothing comes back. */
  notify(method: string, params?: unknown): void;
  /** Send a line as it is. */
  send(line: string): void;
  /** The next message that answers no request of ours (one with id null, say). */
  nextLoose(): Promise<RpcMessage | RpcMessage[]>;
  /** Call a tool. */
  call(name: string, args?: unknown): Promise<ToolResult>;
  /** Close stdin and wait for the program to end. */
  close(): Promise<{ code: number | null; signal: string | null }>;
  /** Every line it wrote to stdout so far. */
  readonly stdout: string[];
  /** All it wrote to stderr so far. */
  stderr(): string;
}

/**
 * The agent files the connector and the tasks command see unless a test
 * gives its own: writer, trainer, financial-advisor and money-helper.
 * Never the person's real ones.
 */
export const TEST_AGENTS = join(import.meta.dirname, "agents");

/** Another way to start it: the program, its arguments and its whole environment, in place of the test's own. */
export interface StartAs {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

/** Start the connector with TASKS_DATA_DIR set to dataDir, the test agents, and `extra` in its environment; or as `as` says. */
export function startConnector(t: TestContext, dataDir: string, extra: Record<string, string> = {}, as?: StartAs): Connector {
  const how = as ?? { command: process.execPath, args: [MAIN], env: childEnv(dataDir, { TASKS_AGENTS_DIR: TEST_AGENTS, ...extra }) };
  const child = spawn(how.command, how.args, { env: how.env, stdio: ["pipe", "pipe", "pipe"] });
  let exited: { code: number | null; signal: string | null } | null = null;
  const exit = new Promise<{ code: number | null; signal: string | null }>((resolve) =>
    // "close", not "exit": by then everything it wrote has been read.
    child.on("close", (code, signal) => {
      exited = { code, signal };
      resolve(exited);
    }),
  );
  t.after(() => {
    if (!exited) child.kill("SIGKILL");
  });

  const stdout: string[] = [];
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => (stderr += chunk));

  const waiting = new Map<string | number, (m: RpcMessage) => void>();
  const loose: (RpcMessage | RpcMessage[])[] = [];
  const looseWaiters: ((m: RpcMessage | RpcMessage[]) => void)[] = [];
  createInterface({ input: child.stdout }).on("line", (line) => {
    stdout.push(line);
    const message = JSON.parse(line) as RpcMessage | RpcMessage[];
    const id = Array.isArray(message) ? undefined : message.id;
    if (id !== undefined && id !== null && waiting.has(id)) {
      waiting.get(id)!(message as RpcMessage);
      waiting.delete(id);
      return;
    }
    const waiter = looseWaiters.shift();
    if (waiter) waiter(message);
    else loose.push(message);
  });

  const within = <T>(what: string, promise: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No answer to ${what} in ${WAIT_MS} ms. stderr: ${stderr}`)), WAIT_MS);
      promise.then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (e) => {
          clearTimeout(timer);
          reject(e);
        },
      );
      // If it ends first, say so at once rather than wait out the timer.
      // (Waiting for the end itself resolves first, as it was attached first.)
      void exit.then((e) => {
        clearTimeout(timer);
        reject(new Error(`The connector ended (${e.code ?? e.signal}) before answering ${what}. stderr: ${stderr}`));
      });
    });

  let nextId = 1;
  const write = (message: unknown) => child.stdin.write(JSON.stringify(message) + "\n");

  const connector: Connector = {
    stdout,
    stderr: () => stderr,
    request(method, params) {
      const id = nextId++;
      const answer = new Promise<RpcMessage>((resolve) => waiting.set(id, resolve));
      write(params === undefined ? { jsonrpc: "2.0", id, method } : { jsonrpc: "2.0", id, method, params });
      return within(method, answer);
    },
    notify(method, params) {
      write(params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params });
    },
    send(line) {
      child.stdin.write(line + "\n");
    },
    nextLoose() {
      const ready = loose.shift();
      if (ready) return Promise.resolve(ready);
      return within("a loose message", new Promise((resolve) => looseWaiters.push(resolve)));
    },
    async call(name, args) {
      const answer = await connector.request("tools/call", args === undefined ? { name } : { name, arguments: args });
      if (answer.error) throw new Error(`tools/call ${name} got a protocol error: ${answer.error.message}`);
      const text: string = answer.result.content[0].text;
      const isError: boolean = answer.result.isError;
      const at = text.indexOf("\n\n");
      return { isError, text, data: isError || at < 0 ? undefined : jsonOrNone(text.slice(at + 2)) };
    },
    close() {
      child.stdin.end();
      return within("closing", exit);
    },
  };
  return connector;
}

/** The value, or undefined when the text isn't JSON (the decision tools answer in plain blocks, Batch 36). */
function jsonOrNone(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Start the connector and go through the handshake, as a session does. */
export async function connect(t: TestContext, dataDir: string, extra: Record<string, string> = {}, as?: StartAs): Promise<Connector> {
  const connector = startConnector(t, dataDir, extra, as);
  const answer = await connector.request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "stand-in client", version: "1" },
  });
  if (answer.error) throw new Error(`initialize failed: ${answer.error.message}`);
  connector.notify("notifications/initialized");
  return connector;
}
