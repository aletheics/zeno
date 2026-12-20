import { describe, expect, it } from "vite-plus/test";
import { evaluateScheduler, type SchedulerTask } from "./scheduler.ts";

function t(
  id: string,
  status: SchedulerTask["status"],
  extra: Partial<SchedulerTask> = {},
): SchedulerTask {
  return { id, status, priority: "medium", dependsOn: [], ...extra };
}

describe("evaluateScheduler", () => {
  it("promotes pending tasks whose dependencies are completed", () => {
    const result = evaluateScheduler({
      tasks: [
        t("done", "completed"),
        t("next", "pending", { dependsOn: ["done"] }),
        t("later", "pending", { dependsOn: ["next"] }),
      ],
      activeRunCount: 0,
      maxConcurrency: 4,
    });
    expect(result.promoteToReady).toEqual(["next"]);
    expect(result.start).toEqual(["next"]);
    expect(result.block).toEqual([]);
  });

  it("never exceeds the concurrency limit and prioritizes urgent work", () => {
    const result = evaluateScheduler({
      tasks: [
        t("low", "ready", { priority: "low" }),
        t("urgent", "ready", { priority: "urgent" }),
        t("high", "ready", { priority: "high" }),
      ],
      activeRunCount: 1,
      maxConcurrency: 2,
    });
    // One slot left → only the urgent task starts.
    expect(result.start).toEqual(["urgent"]);
  });

  it("returns no starts when capacity is exhausted", () => {
    const result = evaluateScheduler({
      tasks: [t("a", "ready"), t("b", "ready")],
      activeRunCount: 4,
      maxConcurrency: 4,
    });
    expect(result.start).toEqual([]);
    const disabled = evaluateScheduler({
      tasks: [t("a", "ready")],
      activeRunCount: 0,
      maxConcurrency: 0,
    });
    expect(disabled.start).toEqual([]);
  });

  it("blocks dependents of failed, blocked or cancelled tasks", () => {
    const result = evaluateScheduler({
      tasks: [
        t("failed", "failed"),
        t("child", "pending", { dependsOn: ["failed"] }),
        t("grandchild", "pending", { dependsOn: ["child"] }),
        t("missing-dep", "pending", { dependsOn: ["nope"] }),
      ],
      activeRunCount: 0,
      maxConcurrency: 4,
    });
    expect(result.block).toEqual(["child", "missing-dep"]);
    expect(result.start).toEqual([]);
  });

  it("keeps ready tasks ready when the dependency is still running", () => {
    const result = evaluateScheduler({
      tasks: [t("running", "running"), t("waiting", "pending", { dependsOn: ["running"] })],
      activeRunCount: 1,
      maxConcurrency: 4,
    });
    expect(result.promoteToReady).toEqual([]);
    expect(result.start).toEqual([]);
    expect(result.block).toEqual([]);
  });
});
