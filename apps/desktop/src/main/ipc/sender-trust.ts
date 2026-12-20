/**
 * Structural view of a BrowserWindow-like trusted window. Kept minimal so the
 * check is unit-testable without Electron.
 */
export interface TrustedWindow {
  isDestroyed(): boolean;
  webContents: {
    mainFrame: unknown;
  };
}

type SenderEvent = {
  sender: unknown;
  senderFrame: unknown;
};

/**
 * True only for the top-level main frame of a live registered window.
 * Sub-frames, guest content and destroyed windows are rejected.
 * Adapted from Orca `src/main/ipc/renderer-requests/main-renderer-sender-trust.ts`
 * (MIT, Copyright (c) 2026 Lovecast Inc. — see NOTICE).
 */
export function isTrustedIpcSender(
  event: SenderEvent,
  windows: readonly (TrustedWindow | null | undefined)[],
): boolean {
  return windows.some((win) => {
    if (!win || win.isDestroyed()) return false;
    return event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
  });
}

/** Reject IPC from anything other than a registered top-level window frame. */
export function assertTrustedIpcSender(
  event: SenderEvent,
  windows: readonly (TrustedWindow | null | undefined)[],
): void {
  if (!isTrustedIpcSender(event, windows)) {
    throw new Error("不受信任的 IPC 发送方");
  }
}
