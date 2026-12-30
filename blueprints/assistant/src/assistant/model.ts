// The language model behind the assistant, as one small interface, so the
// provider is a setting and not code.
//
// `openaiModel` speaks the OpenAI chat completions API (streaming, tools),
// which the customer's own OpenAI key, the platform's LLM gateway and most
// other providers all answer. Which one is three settings of the instance:
//
//   ASSISTANT_LLM_URL    the API's base address (default https://api.openai.com/v1)
//   ASSISTANT_LLM_MODEL  the model's name there (the settings' `model` wins)
//   ASSISTANT_LLM_KEY    the key: a secret (env KB_SECRET_ASSISTANT_LLM_KEY)
//   ASSISTANT_LLM_OPTIONS  optional: a JSON object of the provider's own request fields, sent with
//                        every request, e.g. {"thinking":{"type":"disabled"}} (see llmOptions)
//
// `previewModel` needs no key: it answers with the best passage the search
// finds, word for word. It is what a local run and the editor's preview use
// (test data, no secrets), so the widget, the search and the content can be
// tried there. It is never used on an instance.

import type { Lang } from "./search.ts";

export interface ToolCall {
  id: string;
  name: string;
  /** JSON, as the model wrote it. */
  arguments: string;
}

export type ChatMessage = { role: "system" | "user"; content: string } | { role: "assistant"; content: string; tool_calls?: ToolCall[] } | { role: "tool"; tool_call_id: string; content: string };

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ModelRequest {
  messages: ChatMessage[];
  tools: ToolSpec[];
  /** The conversation's language (the preview model's fixed texts follow it). */
  lang: Lang;
  signal: AbortSignal;
  /** Called with each piece of the answer's text as it arrives. May throw to stop the answer. */
  onText(piece: string): void;
}

export interface ModelResult {
  text: string;
  toolCalls: ToolCall[];
  usage: { input: number; output: number };
}

export interface Model {
  /** The model's name, for the log. */
  name: string;
  complete(request: ModelRequest): Promise<ModelResult>;
}

/** The provider did not answer, or refused: the visitor gets the contact details instead. */
export class ModelError extends Error {
  /** A short code for the log: HTTP_401, HTTP_429, NETWORK, BAD_STREAM. Never the provider's text (it may quote the key). */
  readonly code: string;
  constructor(code: string) {
    super(`The language model is not available (${code})`);
    this.name = "ModelError";
    this.code = code;
  }
}

export const DEFAULT_LLM_URL = "https://api.openai.com/v1";
export const DEFAULT_LLM_MODEL = "gpt-6-luna";
export const LLM_KEY_SECRET = "ASSISTANT_LLM_KEY";

interface StreamChunk {
  choices?: {
    delta?: {
      content?: string | null;
      tool_calls?: {
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

/** A provider that sends nothing for this long is given up on: the visitor gets the fixed text and the contact details instead of waiting. */
export const MODEL_QUIET_MS = 30_000;

/**
 * The provider's own request fields from ASSISTANT_LLM_OPTIONS. They exist for what the chat completions API
 * leaves to each provider, above all switching a model's thinking off: a thinking model is slower and dearer
 * than a visitor's question needs, and some providers refuse a tool round unless the thinking text is sent
 * back, which this assistant does not keep. A value that is not a JSON object stops the start: an assistant
 * that silently ran without it would fail later, at the provider, in front of a visitor.
 */
export function llmOptions(raw: string | undefined): Record<string, unknown> {
  if (!raw?.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("ASSISTANT_LLM_OPTIONS is not JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("ASSISTANT_LLM_OPTIONS must be a JSON object");
  return parsed as Record<string, unknown>;
}

export function openaiModel(options: { url: string; key: string; model: string; fetch: typeof fetch; quietMs?: number; extra?: Record<string, unknown> }): Model {
  const quietMs = options.quietMs ?? MODEL_QUIET_MS;
  const endpoint = `${options.url.replace(/\/+$/, "")}/chat/completions`;
  return {
    name: options.model,
    async complete({ messages, tools, signal: outer, onText }) {
      // The caller's signal, plus our own clock: it is wound up again by every piece the provider sends.
      const watch = new AbortController();
      const signal = watch.signal;
      const leave = () => watch.abort();
      if (outer.aborted) leave();
      outer.addEventListener("abort", leave, { once: true });
      let quiet = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wind = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          quiet = true;
          watch.abort();
        }, quietMs);
      };
      wind();
      try {
        return await call();
      } catch (err) {
        if (quiet && !outer.aborted) throw new ModelError("TIMEOUT");
        throw err;
      } finally {
        clearTimeout(timer);
        outer.removeEventListener("abort", leave);
      }

      async function call(): Promise<ModelResult> {
        const body = {
          // The provider's own fields first: what this assistant sets itself is not theirs to change.
          ...options.extra,
          model: options.model,
          stream: true,
          stream_options: { include_usage: true },
          messages: messages.map((m) =>
            m.role === "assistant" && m.tool_calls?.length
              ? {
                  role: m.role,
                  content: m.content || null,
                  tool_calls: m.tool_calls.map((c) => ({
                    id: c.id,
                    type: "function",
                    function: { name: c.name, arguments: c.arguments },
                  })),
                }
              : m,
          ),
          ...(tools.length ? { tools: tools.map((t) => ({ type: "function", function: t })) } : {}),
        };
        let res: Response;
        try {
          res = await options.fetch(endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${options.key}`,
            },
            body: JSON.stringify(body),
            signal,
          });
        } catch (err) {
          if (signal.aborted) throw err;
          throw new ModelError("NETWORK");
        }
        if (!res.ok || !res.body) {
          await res.body?.cancel().catch(() => {});
          throw new ModelError(`HTTP_${res.status}`);
        }
        const result: ModelResult = {
          text: "",
          toolCalls: [],
          usage: { input: 0, output: 0 },
        };
        const calls: ToolCall[] = [];
        const take = (line: string) => {
          if (!line.startsWith("data:")) return;
          const data = line.slice(5).trim();
          if (data === "" || data === "[DONE]") return;
          let chunk: StreamChunk;
          try {
            chunk = JSON.parse(data) as StreamChunk;
          } catch {
            throw new ModelError("BAD_STREAM");
          }
          if (chunk.usage)
            result.usage = {
              input: chunk.usage.prompt_tokens ?? 0,
              output: chunk.usage.completion_tokens ?? 0,
            };
          const delta = chunk.choices?.[0]?.delta;
          if (!delta) return;
          if (delta.content) {
            result.text += delta.content;
            onText(delta.content);
          }
          for (const part of delta.tool_calls ?? []) {
            const call = (calls[part.index] ??= {
              id: "",
              name: "",
              arguments: "",
            });
            if (part.id) call.id = part.id;
            if (part.function?.name) call.name += part.function.name;
            if (part.function?.arguments) call.arguments += part.function.arguments;
          }
        };
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            wind();
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop()!;
            for (const line of lines) take(line.trimEnd());
          }
          take(buffer.trimEnd());
        } catch (err) {
          await reader.cancel().catch(() => {});
          if (signal.aborted || err instanceof ModelError || !(err instanceof TypeError)) throw err;
          throw new ModelError("NETWORK");
        }
        result.toolCalls = calls.filter((c) => c && c.name !== "").map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
        return result;
      }
    },
  };
}

/**
 * The model of a local run and the editor's preview: no provider, no key.
 * It searches with the visitor's question and answers with the best passage
 * as written, or says that the content does not have it (`noAnswer`).
 */
export function previewModel(noAnswer: (lang: Lang) => string): Model {
  return {
    name: "preview",
    async complete({ messages, tools, lang, onText }) {
      const result: ModelResult = {
        text: "",
        toolCalls: [],
        usage: { input: 0, output: 0 },
      };
      const lastUser = messages.findLastIndex((m) => m.role === "user");
      const since = messages.slice(lastUser + 1);
      const lastTool = since.findLast((m) => m.role === "tool");
      const has = (name: string) => tools.some((t) => t.name === name);
      const say = (text: string) => {
        result.text = text;
        onText(text);
      };
      if (!lastTool && has("search_content")) {
        result.toolCalls = [
          {
            id: "preview_search",
            name: "search_content",
            arguments: JSON.stringify({
              query: (messages[lastUser] as { content: string }).content,
            }),
          },
        ];
        return result;
      }
      const found = lastTool
        ? (JSON.parse(lastTool.content) as {
            code: string;
            results?: { ref: number; text: string }[];
          })
        : { code: "NO_RESULTS" };
      const best = found.results?.[0];
      if (best) say(`${best.text.length > 500 ? `${best.text.slice(0, 500).replace(/\s+\S*$/, "")}…` : best.text} [${best.ref}]`);
      else if (found.code === "NO_RESULTS" && has("mark_unanswered"))
        result.toolCalls = [
          {
            id: "preview_mark",
            name: "mark_unanswered",
            arguments: JSON.stringify({ reason: "missing" }),
          },
        ];
      else say(noAnswer(lang));
      return result;
    },
  };
}
