import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isRecord } from "./tool-metadata.js";
import { onReloadShutdown } from "./extension-lifecycle.js";

interface ThemeLike {
  fg(color: string, text: string): string;
}

interface MarkdownTransformContextLike {
  messageType: string;
}

type MarkdownTransformerLike = (markdown: string, context: MarkdownTransformContextLike) => string;

// Pi 1.0 added registerMarkdownTransformer; the dev types pin an older Pi.
type MarkdownTransformerHost = {
  registerMarkdownTransformer?: (transformer: MarkdownTransformerLike) => void;
};

const THINKING_LABEL = "Thinking:";

// Earlier versions wrote the label into the stored message on message_end:
// `theme.fg("accent", "Thinking:") + " " + theme.fg("thinkingText", text)`, or
// `"Thinking: " + text` without a theme. Those sessions still hold it, so both
// exact shapes are unwrapped before an LLM call; anything else is left alone.
const LEGACY_THEMED_LABEL = /^\x1b\[[0-9;]*mThinking:\x1b\[39m \x1b\[[0-9;]*m([\s\S]*)\x1b\[39m$/;
const LEGACY_PLAIN_LABEL = /^Thinking: ([\s\S]*)$/;
const LEGACY_THEMED_LABEL_OPENER = /\x1b\[[0-9;]*mThinking:\x1b\[39m \x1b\[[0-9;]*m/g;

const registeredThinkingApis = new WeakSet<ExtensionAPI>();

function unwrapLegacyThinkingLabel(text: string): string {
  const themed = LEGACY_THEMED_LABEL.exec(text);
  if (themed) {
    return themed[1] ?? "";
  }
  const plain = LEGACY_PLAIN_LABEL.exec(text);
  return plain ? (plain[1] ?? "") : text;
}

function unwrapThinkingBlocks(content: unknown[]): { content: unknown[]; changed: boolean } {
  let changed = false;
  const next = content.map((block) => {
    if (!isRecord(block) || block.type !== "thinking" || typeof block.thinking !== "string") {
      return block;
    }
    const thinking = unwrapLegacyThinkingLabel(block.thinking);
    if (thinking === block.thinking) {
      return block;
    }
    changed = true;
    return { ...block, thinking };
  });
  return { content: changed ? next : content, changed };
}

function handleThinkingContextEvent(event: unknown, ctx: ExtensionContext | undefined): void {
  try {
    if (!isRecord(event) || !Array.isArray(event.messages)) {
      return;
    }

    const messages = event.messages as unknown[];
    for (let index = 0; index < messages.length; index++) {
      const message = messages[index];
      if (!isRecord(message) || message.role !== "assistant" || !Array.isArray(message.content)) {
        continue;
      }
      const unwrapped = unwrapThinkingBlocks(message.content);
      if (unwrapped.changed) {
        messages[index] = { ...message, content: unwrapped.content };
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    ctx?.ui?.notify(`Thinking context sanitization failed: ${message}`, "warning");
  }
}

export function labelThinkingMarkdown(markdown: string, theme: ThemeLike | undefined): string {
  // A legacy session's stored blocks already carry the label; show it once.
  const body = markdown.replace(LEGACY_THEMED_LABEL_OPENER, "");
  const label = theme ? theme.fg("accent", THINKING_LABEL) : THINKING_LABEL;
  return `${label} ${body}`;
}

export function registerThinkingLabeling(pi: ExtensionAPI): void {
  if (registeredThinkingApis.has(pi)) {
    return;
  }
  registeredThinkingApis.add(pi);

  onReloadShutdown(pi, () => {
    registeredThinkingApis.delete(pi);
  });

  // The label is display-only: it is added when Pi renders a thinking block and
  // never written into the message, so the session file and every later model
  // request keep the thinking exactly as the provider returned it.
  // Read the theme at render time, so a theme switch applies to the label too.
  let ui: { theme?: ThemeLike } | undefined;
  pi.on("session_start", async (_event, ctx) => {
    ui = ctx?.ui;
  });

  const host = pi as unknown as MarkdownTransformerHost;
  if (typeof host.registerMarkdownTransformer === "function") {
    host.registerMarkdownTransformer((markdown, context) =>
      context.messageType === "assistant-thinking" ? labelThinkingMarkdown(markdown, ui?.theme) : markdown,
    );
  }

  pi.on("context", async (event, ctx) => {
    handleThinkingContextEvent(event, ctx);
  });
}
