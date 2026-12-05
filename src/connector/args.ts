// Checking a tool's arguments against its input schema, here in the
// connector, whatever the client did or didn't check. Only the parts of JSON
// Schema the tools use: an object with named properties, nothing else
// allowed, and for each value its types, a list of allowed values, a pattern,
// a minimum length, a range, a list's length and items, or an object's own
// properties (the same again, one level down).
//
// A refusal is a StoreError "invalid" with a plain message, so it reaches the
// agent the same way as the store's own refusals.

import { StoreError } from "../store/types.ts";

export type JsonType = "string" | "integer" | "boolean" | "null" | "array" | "object";

export interface PropertySchema {
  type: JsonType | JsonType[];
  description: string;
  enum?: readonly (string | null)[];
  pattern?: string;
  minLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  /** Each item: a word from a list, or anything a property can be (Batch 36: a decision's options and files). */
  items?: { type: "string"; enum: readonly string[] } | PropertySchema;
  /** For an object: its properties. Nothing else is allowed in it. */
  properties?: Record<string, PropertySchema>;
  required?: string[];
  additionalProperties?: false;
}

export interface InputSchema {
  type: "object";
  properties: Record<string, PropertySchema>;
  required: string[];
  additionalProperties: false;
}

export const DAY_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";
export const TIME_PATTERN = "^([01]\\d|2[0-3]):[0-5]\\d$";
export const MOMENT_PATTERN = "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,3})?)?(Z|[+-]\\d{2}:\\d{2})?$";

/** How each pattern is described when a value doesn't match it. */
const PATTERN_WORDS: Record<string, string> = {
  [DAY_PATTERN]: "a day written YYYY-MM-DD, like 2026-11-14",
  [MOMENT_PATTERN]: "a date and time, like 2026-11-14T09:00",
  [TIME_PATTERN]: "a time written HH:MM, 24-hour, like 09:30",
};

const TYPE_WORDS: Record<JsonType, string> = {
  string: "text",
  integer: "a whole number",
  boolean: "true or false",
  null: "null",
  array: "a list",
  object: "an object",
};

const invalid = (message: string) => new StoreError("invalid", message);

function jsonType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

/** The properties of an object value, checked against `properties` as checkArguments does the arguments. */
function checkObject(key: string, properties: Record<string, PropertySchema>, required: string[], value: Record<string, unknown>): void {
  const names = Object.keys(properties);
  for (const name of Object.keys(value)) {
    if (!Object.hasOwn(properties, name)) throw invalid(`"${key}" has no "${name}". It takes: ${names.join(", ")}.`);
  }
  for (const name of required) {
    if (!Object.hasOwn(value, name)) throw invalid(`"${key}" needs "${name}".`);
  }
  for (const name of Object.keys(value)) checkValue(`${key}.${name}`, properties[name]!, value[name]);
}

function checkValue(key: string, schema: PropertySchema, value: unknown): void {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (!types.includes(jsonType(value) as JsonType)) {
    if (key === "id") {
      const decision = schema.description.startsWith("The decision's");
      throw invalid(decision ? `"id" must be a decision's id, like "D-7" or 7.` : `"id" must be a task's id, like "T-5" or 5.`);
    }
    throw invalid(`"${key}" must be ${types.map((t) => TYPE_WORDS[t]).join(" or ")}.`);
  }
  if (schema.enum && !schema.enum.includes(value as string | null)) {
    const words = schema.enum.filter((v) => v !== null).join(", ");
    throw invalid(`"${key}" must be one of: ${words}${schema.enum.includes(null) ? " (or null to clear it)" : ""}.`);
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) throw invalid(`"${key}" can't be empty.`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      throw invalid(`"${key}" must be ${PATTERN_WORDS[schema.pattern] ?? "in the right form"}.`);
    }
  }
  if (typeof value === "number") {
    if ((schema.minimum !== undefined && value < schema.minimum) || (schema.maximum !== undefined && value > schema.maximum)) {
      throw invalid(`"${key}" must be from ${schema.minimum ?? "any"} to ${schema.maximum ?? "any"}.`);
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      throw invalid(schema.minItems === 1 ? `"${key}" can't be an empty list.` : `"${key}" needs at least ${schema.minItems}.`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) throw invalid(`"${key}" can hold at most ${schema.maxItems}.`);
    const items = schema.items;
    if (items && "description" in items) value.forEach((v, i) => checkValue(`${key}[${i + 1}]`, items, v));
    else if (items) {
      const words = items.enum!;
      if (value.some((v) => typeof v !== "string" || !words.includes(v))) throw invalid(`"${key}" can only hold: ${words.join(", ")}.`);
    }
  }
  if (schema.properties && jsonType(value) === "object") {
    checkObject(key, schema.properties, schema.required ?? [], value as Record<string, unknown>);
  }
}

/**
 * The arguments, checked: every one named by the schema and of the right
 * kind, and every required one there. Anything else is refused, including
 * any attempt to say who is calling.
 */
export function checkArguments(tool: string, schema: InputSchema, args: unknown): Record<string, unknown> {
  if (args === undefined) args = {};
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    throw invalid(`The arguments to ${tool} must be an object.`);
  }
  const given = args as Record<string, unknown>;
  const names = Object.keys(schema.properties);
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(schema.properties, key)) {
      const takes = names.length ? `It takes: ${names.join(", ")}.` : "It takes none.";
      throw invalid(`${tool} has no argument "${key}", so nothing was done. ${takes}`);
    }
  }
  for (const key of schema.required) {
    if (!Object.hasOwn(given, key)) throw invalid(`${tool} needs "${key}".`);
  }
  for (const key of Object.keys(given)) checkValue(key, schema.properties[key]!, given[key]);
  return given;
}

/** Whether "YYYY-MM-DD" (already matching DAY_PATTERN's form) is a day on the calendar. */
export function isRealDay(text: string): boolean {
  const [y, m, d] = text.slice(0, 10).split("-").map(Number) as [number, number, number];
  const day = new Date(Date.UTC(y, m - 1, d));
  return day.getUTCFullYear() === y && day.getUTCMonth() === m - 1 && day.getUTCDate() === d;
}

/** The moment a date-time names (already matching MOMENT_PATTERN). With no zone, it is the Mac's own time. */
export function parseMoment(key: string, text: string): Date {
  const at = new Date(text);
  if (Number.isNaN(at.getTime()) || !isRealDay(text)) throw invalid(`"${key}" isn't a real date and time: ${text}.`);
  return at;
}
