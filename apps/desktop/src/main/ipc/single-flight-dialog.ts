import {
  dialog,
  type BrowserWindow,
  type OpenDialogOptions,
  type OpenDialogReturnValue,
} from "electron";

const CANCELED: OpenDialogReturnValue = { canceled: true, filePaths: [] };

let openDialogInFlight = false;

/**
 * Only one OS file picker may be open at a time; overlapping requests resolve
 * as canceled so a double-click cannot queue one picker per click.
 *
 * Adapted from Orca `src/main/ipc/dialogs/single-flight-open-dialog.ts`
 * (MIT, Copyright (c) 2026 Lovecast Inc. — see NOTICE).
 */
export async function showSingleFlightOpenDialog(
  parentWindow: BrowserWindow | null | undefined,
  options: OpenDialogOptions,
): Promise<OpenDialogReturnValue> {
  if (openDialogInFlight) {
    return CANCELED;
  }
  openDialogInFlight = true;
  try {
    return parentWindow && !parentWindow.isDestroyed()
      ? await dialog.showOpenDialog(parentWindow, options)
      : await dialog.showOpenDialog(options);
  } finally {
    openDialogInFlight = false;
  }
}
