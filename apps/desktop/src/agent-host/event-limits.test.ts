import { describe, expect, it } from "vite-plus/test";
import { limitRuntimeEvent, truncateEventText } from "./event-limits.ts";

describe("limitRuntimeEvent", () => {
  it("returns small events unchanged", () => {
    const event = {
      type: "tool.completed",
      toolCallId: "t1",
      toolName: "read",
      output: "ok",
      isError: false,
    } as const;
    expect(limitRuntimeEvent(event, 100)).toBe(event);
  });

  it("truncates oversized tool, shell and custom message output without dropping the event", () => {
    const big = "x".repeat(50);
    const tool = limitRuntimeEvent(
      {
        type: "tool.completed",
        toolCallId: "t1",
        toolName: "bash",
        output: big,
        isError: false,
        details: { diff: "keep me" },
      },
      10,
    );
    expect(tool.type).toBe("tool.completed");
    if (tool.type !== "tool.completed") throw new Error("type narrowed");
    expect(tool.output).toBe("xxxxxxxxxx\n…[truncated 40 characters]");
    expect(tool.details).toEqual({ diff: "keep me" });

    const shell = limitRuntimeEvent(
      {
        type: "shell.completed",
        command: "ls",
        output: big,
        exitCode: 0,
        excludeFromContext: false,
      },
      10,
    );
    if (shell.type !== "shell.completed") throw new Error("type narrowed");
    expect(shell.output).toContain("[truncated 40 characters]");

    const custom = limitRuntimeEvent(
      { type: "custom.message", customType: "note", content: big },
      4,
    );
    if (custom.type !== "custom.message") throw new Error("type narrowed");
    expect(custom.content).toBe("xxxx\n…[truncated 46 characters]");
  });

  it("does not mutate the input event", () => {
    const output = "y".repeat(20);
    const event = {
      type: "tool.completed",
      toolCallId: "t1",
      toolName: "bash",
      output,
      isError: false,
    } as const;
    limitRuntimeEvent(event, 5);
    expect(event.output).toBe(output);
    expect(truncateEventText("short", 40)).toBe("short");
  });
});
