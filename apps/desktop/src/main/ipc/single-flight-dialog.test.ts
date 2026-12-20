import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const showOpenDialog = vi.fn();

vi.mock("electron", () => ({
  dialog: { showOpenDialog },
}));

const { showSingleFlightOpenDialog } = await import("./single-flight-dialog.ts");

describe("showSingleFlightOpenDialog", () => {
  beforeEach(() => {
    showOpenDialog.mockReset();
  });

  it("resolves overlapping picker requests as canceled while one is open", async () => {
    let resolveFirst: (value: { canceled: boolean; filePaths: string[] }) => void = () => {};
    showOpenDialog.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve;
      }),
    );

    const first = showSingleFlightOpenDialog(null, { title: "pick" });
    const second = await showSingleFlightOpenDialog(null, { title: "pick" });
    expect(second).toEqual({ canceled: true, filePaths: [] });

    resolveFirst({ canceled: false, filePaths: ["/tmp/a"] });
    await expect(first).resolves.toEqual({ canceled: false, filePaths: ["/tmp/a"] });
    expect(showOpenDialog).toHaveBeenCalledTimes(1);
  });

  it("releases the guard after the dialog settles", async () => {
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await showSingleFlightOpenDialog(null, { title: "first" });
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ["/tmp/b"] });
    await expect(showSingleFlightOpenDialog(null, { title: "second" })).resolves.toEqual({
      canceled: false,
      filePaths: ["/tmp/b"],
    });
  });
});
