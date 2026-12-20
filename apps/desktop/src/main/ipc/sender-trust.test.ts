import { describe, expect, it } from "vite-plus/test";
import { assertTrustedIpcSender, isTrustedIpcSender, type TrustedWindow } from "./sender-trust.ts";

function fakeWindow(
  mainFrame: object,
  destroyed = false,
): TrustedWindow & {
  webContents: { mainFrame: unknown };
} {
  const webContents = { mainFrame };
  return {
    isDestroyed: () => destroyed,
    webContents,
  };
}

describe("isTrustedIpcSender", () => {
  it("accepts the top-level frame of a live registered window", () => {
    const mainFrame = {};
    const win = fakeWindow(mainFrame);
    const event = {
      sender: win.webContents,
      senderFrame: mainFrame,
    };
    expect(isTrustedIpcSender(event, [null, win])).toBe(true);
  });

  it("rejects sub-frames, destroyed windows and unknown senders", () => {
    const mainFrame = {};
    const win = fakeWindow(mainFrame);
    const destroyed = fakeWindow({}, true);
    expect(isTrustedIpcSender({ sender: win.webContents, senderFrame: {} }, [win])).toBe(false);
    expect(
      isTrustedIpcSender({ sender: destroyed.webContents, senderFrame: destroyed.webContents }, [
        destroyed,
      ]),
    ).toBe(false);
    expect(isTrustedIpcSender({ sender: {}, senderFrame: mainFrame }, [win])).toBe(false);
    expect(isTrustedIpcSender({ sender: win.webContents, senderFrame: mainFrame }, [])).toBe(false);
  });

  it("throws from the assert wrapper for untrusted senders", () => {
    const mainFrame = {};
    const win = fakeWindow(mainFrame);
    expect(() =>
      assertTrustedIpcSender({ sender: win.webContents, senderFrame: mainFrame }, [win]),
    ).not.toThrow();
    expect(() => assertTrustedIpcSender({ sender: {}, senderFrame: {} }, [win])).toThrow(
      "不受信任的 IPC 发送方",
    );
  });
});
