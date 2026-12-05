// The Model Context Protocol, as much of it as the connector needs: JSON-RPC
// 2.0 messages to start a session, list the tools and call them. Written from
// the published specification at modelcontextprotocol.io, for the revisions
// that start with an initialize handshake (2025-11-25 and earlier). A client
// that first asks server/discover (the newer revisions) gets "method not
// found", which the specification tells it to take as a sign to fall back to
// initialize.
//
// Adapted from Corillo's MCP server (src/mcp/protocol.ts, by the same author,
// MIT): the switch over methods, the protocol-version list and how one is
// chosen, the error codes, and ignoring responses and notifications.
//
// Nothing here knows who is calling: the host works that out for each call.

import { APP_NAME } from "../name.ts";
import { INSTRUCTIONS, isTool, SERVER_VERSION, toolList } from "./tools.ts";

/** The protocol revisions the connector speaks, newest first. */
export const PROTOCOL_VERSIONS: readonly string[] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export interface ToolOutcome {
  text: string;
  isError: boolean;
}

/** Runs one tool call. Never rejects: a refusal or a failure is an outcome with isError. */
export type CallTool = (name: string, args: unknown) => Promise<ToolOutcome>;

type Id = string | number | null;
export type Response =
  | { jsonrpc: "2.0"; id: Id; result: unknown }
  | { jsonrpc: "2.0"; id: Id; error: { code: number; message: string } };

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;

const errorResponse = (id: Id, code: number, message: string): Response => ({ jsonrpc: "2.0", id, error: { code, message } });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The answer to one line from the client, or null when there is nothing to
 * send back. A tool call can wait on Reminders (its helper), so this is async;
 * main.ts answers lines in the order they came.
 */
export async function handleLine(line: string, callTool: CallTool): Promise<Response | Response[] | null> {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return errorResponse(null, PARSE_ERROR, "That line wasn't valid JSON.");
  }
  if (Array.isArray(message)) {
    // A batch (allowed by the 2025-03-26 revision).
    if (message.length === 0) return errorResponse(null, INVALID_REQUEST, "An empty batch.");
    const answers: Response[] = [];
    for (const m of message) {
      const answer = await handleMessage(m, callTool);
      if (answer !== null) answers.push(answer);
    }
    return answers.length ? answers : null;
  }
  return handleMessage(message, callTool);
}

async function handleMessage(message: unknown, callTool: CallTool): Promise<Response | null> {
  if (!isObject(message) || message.jsonrpc !== "2.0") return errorResponse(null, INVALID_REQUEST, "Not a JSON-RPC 2.0 message.");
  const hasId = typeof message.id === "string" || typeof message.id === "number";
  if (typeof message.method !== "string") {
    // A response to a request of ours: the connector sends none, so there is nothing to do.
    if ("result" in message || "error" in message) return null;
    return errorResponse(hasId ? (message.id as string | number) : null, INVALID_REQUEST, "The message has no method.");
  }
  // A notification (initialized, cancelled and so on): nothing to answer.
  if (!hasId) return null;
  const id = message.id as string | number;
  const params = isObject(message.params) ? message.params : {};
  const ok = (result: unknown): Response => ({ jsonrpc: "2.0", id, result });

  switch (message.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: APP_NAME, version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: toolList() });
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      if (!isTool(name)) return errorResponse(id, INVALID_PARAMS, `There is no tool named ${name || "(none)"}.`);
      const outcome = await callTool(name, params.arguments);
      return ok({ content: [{ type: "text", text: outcome.text }], isError: outcome.isError });
    }
    default:
      return errorResponse(id, METHOD_NOT_FOUND, `${APP_NAME} doesn't support ${message.method}.`);
  }
}
