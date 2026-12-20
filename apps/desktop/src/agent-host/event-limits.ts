import type { RuntimeEvent } from "@zeno/contracts";

/**
 * Upper bound for large text fields carried in a single RuntimeEvent before it
 * crosses the utility-process MessagePort to main and gets persisted/forwarded.
 * Oversized tool/shell output is truncated instead of dropping the whole event,
 * so lifecycle events around it still arrive in order.
 */
export const MAX_RUNTIME_EVENT_TEXT_CHARS = 1_000_000;

export function truncateEventText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n…[truncated ${omitted} characters]`;
}

/**
 * Clamp oversized text payloads on a projected RuntimeEvent. Pure; returns the
 * same reference when nothing needs trimming.
 *
 * Mirrors the intent of Orca's oversized-event salvage
 * (`src/main/pi/rpc/rpc-protocol.ts` `piRpcSkippedEvent`), adapted to Zeno's
 * MessagePort event shape (MIT, Copyright (c) 2026 Lovecast Inc. — see NOTICE).
 */
export function limitRuntimeEvent(
  event: RuntimeEvent,
  maxChars: number = MAX_RUNTIME_EVENT_TEXT_CHARS,
): RuntimeEvent {
  switch (event.type) {
    case "tool.completed":
      if (event.output.length <= maxChars) return event;
      return { ...event, output: truncateEventText(event.output, maxChars) };
    case "shell.completed":
      if (event.output.length <= maxChars) return event;
      return { ...event, output: truncateEventText(event.output, maxChars) };
    case "custom.message":
      if (event.content.length <= maxChars) return event;
      return { ...event, content: truncateEventText(event.content, maxChars) };
    case "message.failed":
      if (event.message.length <= maxChars) return event;
      return { ...event, message: truncateEventText(event.message, maxChars) };
    default:
      return event;
  }
}
