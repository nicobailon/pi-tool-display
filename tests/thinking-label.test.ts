import assert from "node:assert/strict";
import test from "node:test";
import { registerThinkingLabeling } from "../src/thinking-label.ts";

type Handler = (event: unknown, ctx?: unknown) => Promise<void> | void;
type Transformer = (markdown: string, context: { messageType: string }) => string;

const theme = { fg: (color: string, text: string) => `<${color}>${text}</${color}>` };

function register(): { handlers: Map<string, Handler[]>; transformers: Transformer[] } {
  const handlers = new Map<string, Handler[]>();
  const transformers: Transformer[] = [];
  registerThinkingLabeling({
    on(eventName: string, handler: Handler): void {
      handlers.set(eventName, [...(handlers.get(eventName) ?? []), handler]);
    },
    registerMarkdownTransformer(transformer: Transformer): void {
      transformers.push(transformer);
    },
  } as never);
  return { handlers, transformers };
}

async function emit(handlers: Map<string, Handler[]>, eventName: string, event: unknown, ctx?: unknown): Promise<void> {
  for (const handler of handlers.get(eventName) ?? []) await handler(event, ctx);
}

test("a finished assistant message keeps its thinking exactly as the provider returned it", async () => {
  const { handlers } = register();
  const thinking = "Checking the log for the cause.\n\n";
  const message = {
    role: "assistant",
    api: "anthropic-messages",
    content: [{ type: "thinking", thinking, thinkingSignature: "sig" }, { type: "text", text: "Done." }],
  };
  const before = structuredClone(message);

  await emit(handlers, "message_update", { message }, { ui: { theme } });
  await emit(handlers, "message_end", { message }, { ui: { theme } });

  assert.deepEqual(message, before);
});

test("thinking is labeled only where Pi renders it", async () => {
  const { handlers, transformers } = register();
  await emit(handlers, "session_start", {}, { ui: { theme } });
  assert.equal(transformers.length, 1);
  const [transform] = transformers;

  assert.equal(
    transform!("checking options", { messageType: "assistant-thinking" }),
    "<accent>Thinking:</accent> checking options",
  );
  assert.equal(transform!("plain reply", { messageType: "assistant" }), "plain reply");
  assert.equal(transform!("my prompt", { messageType: "user" }), "my prompt");
});

test("a block stored with the old label shows the label once", async () => {
  const { transformers } = register();
  const stored = "\x1b[38;2;254;188;56mThinking:\x1b[39m \x1b[38;2;119;125;136mold reasoning\x1b[39m";

  assert.equal(
    transformers[0]!(stored, { messageType: "assistant-thinking" }),
    "Thinking: old reasoning\x1b[39m",
  );
});

test("before an LLM call, the old stored label is removed and the text inside is kept whole", async () => {
  const { handlers } = register();
  const event = {
    messages: [
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "\x1b[38;2;254;188;56mThinking:\x1b[39m \x1b[38;2;119;125;136m163ms is the p50.\x1b[39m", thinkingSignature: "a" },
          { type: "thinking", thinking: "Thinking: plain form", thinkingSignature: "b" },
          { type: "text", text: "Thinking: text blocks are not touched" },
        ],
      },
      { role: "user", content: "Thinking: user text is not touched" },
    ],
  };

  await emit(handlers, "context", event);

  assert.deepEqual(event.messages, [
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "163ms is the p50.", thinkingSignature: "a" },
        { type: "thinking", thinking: "plain form", thinkingSignature: "b" },
        { type: "text", text: "Thinking: text blocks are not touched" },
      ],
    },
    { role: "user", content: "Thinking: user text is not touched" },
  ]);
});

test("before an LLM call, unlabeled thinking passes through unchanged", async () => {
  const { handlers } = register();
  const message = { role: "assistant", content: [{ type: "thinking", thinking: "\x1b[31m;2m raw\n\n", thinkingSignature: "s" }] };
  const event = { messages: [message] };

  await emit(handlers, "context", event);

  assert.equal(event.messages[0], message);
});
