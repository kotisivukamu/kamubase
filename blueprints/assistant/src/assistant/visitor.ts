// Tools for signed-in visitors: how the assistant reaches the visitor's own
// records in this app (their bookings, orders, memberships), and changes
// them when the visitor says so.
//
// The split is fixed, so that a tool is hard to write wrong:
//
// - Signing in is not the tool's business. The widget asks for the
//   visitor's email and the code mailed to it (the library's sign-in), and
//   a tool runs only for a signed-in visitor. The tool is handed who that
//   is (`ctx.visitor`), from the session. Nothing the model or the visitor
//   writes can name another person: a tool's input has no place for it,
//   and must not get one.
// - A `read` tool runs when the model calls it, and its result goes to the
//   model as the facts to answer from.
// - A `change` tool never runs because the model called it. The visitor is
//   shown what will be done (`confirm`, written by the tool's code from the
//   checked input, not by the model) with a button, and `run` runs only
//   when they press it. A message, a web page or the model itself cannot
//   cancel a booking; the visitor's own click can.
//
// - An `open` tool is for anyone, signed in or not: a calculation or a
//   lookup that is the same whoever asks (a price for a combination, how
//   long a service takes). It is handed no visitor at all, so it cannot
//   read anyone's records by mistake. The model asks the visitor for what
//   the tool needs and answers from what it returns.
//
// What stays the tool's job: every query is bound to `ctx.visitor.id`.
// example.ts is the pattern to copy; README.md "Tools for signed-in
// visitors" has the checklist.

import { checkToolInput, type DatabaseSync, HTTPException, type ToolInput } from "@kamubase/core";
import type { ToolSpec } from "./model.ts";
import type { Lang } from "./search.ts";

/** The signed-in visitor, from the session. */
export interface Visitor {
  /** The user's id in this app: what a record's owner column holds. */
  id: string;
  /** Proven at sign-in (a code mailed to it). */
  email: string;
  name: string;
}

export interface VisitorToolContext {
  visitor: Visitor;
  /** The conversation's language: what `confirm` and a change's `message` are written in. */
  lang: Lang;
  db: DatabaseSync;
}

/** Thrown by a tool to refuse with words for the model (a read) or the visitor (a change): "No such booking." */
export class VisitorToolError extends Error {}

interface ToolBase<I> {
  /** Lowercase letters, digits and _: what the model calls. */
  name: string;
  /** For the model, in English: what it does, when to use it, what it returns. */
  description: string;
  /** The fields the model fills in (the library's tool input format). Never a user id or an email: the visitor is `ctx.visitor`. */
  input?: ToolInput;
  /** Marker for the type of `input` after the check. */
  readonly __input?: I;
}

export interface ReadTool<I = Record<string, unknown>> extends ToolBase<I> {
  kind: "read";
  /** Returns the visitor's own records as JSON with clear fields. The model answers from it. */
  run(input: I, ctx: VisitorToolContext): unknown | Promise<unknown>;
}

export interface ChangeTool<I = Record<string, unknown>> extends ToolBase<I> {
  kind: "change";
  /**
   * What the visitor is asked to confirm, in `ctx.lang`, e.g. "Cancel the
   * booking: haircut, Tue 12 Jan at 14.00?". Check here that the record is
   * the visitor's and that the change is allowed, and throw a
   * VisitorToolError if not. Changes nothing.
   */
  confirm(input: I, ctx: VisitorToolContext): string | Promise<string>;
  /** Does it, after the visitor pressed the button. Check again: time has passed. Returns what the visitor is told, in `ctx.lang`. */
  run(input: I, ctx: VisitorToolContext): { message: string } | Promise<{ message: string }>;
}

/** What an open tool is handed: no visitor. */
export interface OpenToolContext {
  lang: Lang;
  db: DatabaseSync;
}

export interface OpenTool<I = Record<string, unknown>> extends ToolBase<I> {
  kind: "open";
  /**
   * Returns the answer as JSON with clear fields, the same for anyone who
   * asks. Check the input strictly and throw a VisitorToolError for what the
   * tool does not cover: the model then says so instead of guessing.
   */
  run(input: I, ctx: OpenToolContext): unknown | Promise<unknown>;
}

export type VisitorTool = ReadTool<any> | ChangeTool<any> | OpenTool<any>;

/** Whether the tool is for a signed-in visitor only. */
export const needsSignIn = (tool: VisitorTool): boolean => tool.kind !== "open";

const NAME = /^[a-z][a-z0-9_]{2,39}$/;
const RESERVED = new Set(["search_content", "mark_unanswered", "show_action", "contact_human"]);
/** A field whose name suggests the tool takes the person from its input. */
const IDENTITY_FIELD = /^(user|visitor|customer|owner|account)(_?id)?$|^e?mail$|^email_?address$/i;
export const MAX_VISITOR_TOOLS = 20;

/** Checks the tools once, when the app starts: a mistake stops the start with what to fix. */
export function checkVisitorTools(tools: readonly VisitorTool[]): void {
  const fail = (name: string, why: string): never => {
    throw new Error(`assistant: the visitor tool ${name}: ${why}`);
  };
  if (tools.length > MAX_VISITOR_TOOLS) throw new Error(`assistant: at most ${MAX_VISITOR_TOOLS} visitor tools`);
  const seen = new Set<string>();
  for (const tool of tools) {
    if (!NAME.test(tool.name)) fail(String(tool.name), "the name must be 3-40 lowercase letters, digits and _");
    if (RESERVED.has(tool.name) || seen.has(tool.name)) fail(tool.name, "the name is taken");
    seen.add(tool.name);
    if (typeof tool.description !== "string" || tool.description.trim().length < 20) fail(tool.name, "needs a description for the model (what it does and returns)");
    if (tool.kind !== "read" && tool.kind !== "change" && tool.kind !== "open") fail((tool as VisitorTool).name, 'kind must be "read", "change" or "open"');
    if (typeof tool.run !== "function") fail(tool.name, "needs run");
    if (tool.kind === "change" && typeof tool.confirm !== "function") fail(tool.name, "a change needs confirm: the text the visitor approves");
    for (const field of Object.keys(tool.input?.properties ?? {})) {
      if (IDENTITY_FIELD.test(field)) fail(tool.name, `the input field ${field} looks like the person's identity. The visitor is ctx.visitor, from the session; a tool never takes it as input`);
    }
  }
}

/** The tools as the model is given them. */
export function visitorToolSpecs(tools: readonly VisitorTool[]): ToolSpec[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: `${tool.description.trim()} ${
      tool.kind === "open"
        ? "Works for any visitor. Ask the visitor for an input you do not have; never guess one."
        : tool.kind === "read"
          ? "Works for a signed-in visitor, on their own records only."
          : "Does nothing by itself: the visitor is shown a button to confirm, and the change is made only when they press it."
    }`,
    parameters: { type: "object", properties: tool.input?.properties ?? {}, required: [...(tool.input?.required ?? [])], additionalProperties: false },
  }));
}

/** The model's arguments checked against the tool's declaration. Throws a VisitorToolError saying what is wrong. */
export function visitorToolInput(tool: VisitorTool, raw: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = raw.trim() === "" ? {} : JSON.parse(raw);
  } catch {
    throw new VisitorToolError("The arguments were not JSON.");
  }
  try {
    return checkToolInput(tool.input, parsed);
  } catch (err) {
    if (err instanceof HTTPException) throw new VisitorToolError(err.message);
    throw err;
  }
}
