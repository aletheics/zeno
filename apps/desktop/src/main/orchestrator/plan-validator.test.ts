import { describe, expect, it } from "vite-plus/test";
import type { TaskPlanDraft, TaskPlanDraftTask } from "./plan-validator.ts";
import { normalizeFileScope, validateTaskPlan } from "./plan-validator.ts";

function task(id: string, overrides: Partial<TaskPlanDraftTask> = {}): TaskPlanDraftTask {
  return {
    id,
    title: `Task ${id}`,
    description: `Do ${id}`,
    acceptanceCriteria: ["works"],
    priority: "medium",
    estimatedComplexity: "small",
    requiredCapabilities: [],
    dependsOn: [],
    ...overrides,
  };
}

function plan(tasks: TaskPlanDraftTask[], goal = "Ship the feature"): TaskPlanDraft {
  return { goal, tasks };
}

describe("validateTaskPlan", () => {
  it("accepts a valid DAG and returns a normalized plan", () => {
    const result = validateTaskPlan(
      plan([
        task("a", {
          requiredCapabilities: [" typescript ", "typescript"],
          fileScopes: ["./src/a.ts"],
        }),
        task("b", { dependsOn: ["a"], priority: "high" }),
        task("c", { dependsOn: ["b"] }),
      ]),
    );
    expect(result.ok).toBe(true);
    expect(result.normalized?.goal).toBe("Ship the feature");
    expect(result.normalized?.tasks[0]?.requiredCapabilities).toEqual(["typescript"]);
    expect(result.normalized?.tasks[0]?.fileScopes).toEqual(["src/a.ts"]);
    expect(result.normalized?.tasks[1]?.dependsOn).toEqual(["a"]);
  });

  it("rejects empty goal/tasks, duplicate ids and missing acceptance criteria", () => {
    expect(validateTaskPlan(plan([], " ")).errors.map((e) => e.code)).toEqual([
      "empty_goal",
      "empty_tasks",
    ]);
    expect(validateTaskPlan(plan([task("a"), task("a")])).errors[0]?.code).toBe(
      "duplicate_task_id",
    );
    expect(validateTaskPlan(plan([task("a", { acceptanceCriteria: [] })])).errors[0]?.code).toBe(
      "missing_acceptance_criteria",
    );
    expect(validateTaskPlan(plan([task("a", { title: "  " })])).errors[0]?.code).toBe(
      "empty_title",
    );
  });

  it("rejects unknown, self and cyclic dependencies", () => {
    expect(validateTaskPlan(plan([task("a", { dependsOn: ["missing"] })])).errors[0]?.code).toBe(
      "unknown_dependency",
    );
    expect(validateTaskPlan(plan([task("a", { dependsOn: ["a"] })])).errors[0]?.code).toBe(
      "self_dependency",
    );
    const cyclic = validateTaskPlan(
      plan([task("a", { dependsOn: ["b"] }), task("b", { dependsOn: ["a"] })]),
    );
    expect(cyclic.ok).toBe(false);
    const codes = cyclic.errors.map((e) => e.code);
    expect(codes).toContain("dependency_cycle");
    const cycleError = cyclic.errors.find((e) => e.code === "dependency_cycle");
    expect(cycleError?.message).toContain("a");
    expect(cycleError?.message).toContain("b");
  });

  it("handles untrusted non-object input without throwing", () => {
    expect(validateTaskPlan(null).errors[0]?.code).toBe("invalid_shape");
    expect(validateTaskPlan("plan").errors[0]?.code).toBe("invalid_shape");
    expect(validateTaskPlan({ goal: "x", tasks: [42] }).errors[0]?.code).toBe("invalid_task");
    expect(
      validateTaskPlan({ goal: "x", tasks: [{ ...task("a"), priority: "sky-high" }] }).errors.map(
        (error) => error.code,
      ),
    ).toContain("invalid_priority");
    expect(
      validateTaskPlan({ goal: "x", tasks: [{ ...task("a"), dependsOn: "b" }] }).errors.map(
        (error) => error.code,
      ),
    ).toContain("unknown_dependency");
    expect(
      validateTaskPlan({ goal: "x", tasks: [{ ...task("a"), fileScopes: [123] }] }).errors.map(
        (error) => error.code,
      ),
    ).toContain("invalid_file_scope");
  });

  it("rejects unsafe file scopes", () => {
    expect(normalizeFileScope("../etc/passwd")).toBeNull();
    expect(normalizeFileScope("/abs/path.ts")).toBeNull();
    expect(normalizeFileScope("C:\\repo\\file.ts")).toBeNull();
    expect(normalizeFileScope("src\\a\\..\\b.ts")).toBeNull();
    expect(normalizeFileScope("src\\components\\x.tsx")).toBe("src/components/x.tsx");

    const result = validateTaskPlan(plan([task("a", { fileScopes: ["../secret"] })]));
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => e.code)).toContain("invalid_file_scope");
  });

  it("rejects unordered tasks that declare overlapping file scopes", () => {
    const conflict = validateTaskPlan(
      plan([
        task("a", { fileScopes: ["src/app.ts"] }),
        task("b", { fileScopes: ["src/app.ts", "src/b.ts"] }),
      ]),
    );
    expect(conflict.ok).toBe(false);
    expect(conflict.errors.map((e) => e.code)).toContain("file_scope_conflict");

    // Ordering with a direct dependency resolves the conflict.
    const ordered = validateTaskPlan(
      plan([
        task("a", { fileScopes: ["src/app.ts"] }),
        task("b", { fileScopes: ["src/app.ts"], dependsOn: ["a"] }),
      ]),
    );
    expect(ordered.ok).toBe(true);

    // Transitive ordering also resolves the conflict.
    const transitive = validateTaskPlan(
      plan([
        task("a", { fileScopes: ["src/app.ts"] }),
        task("mid", { dependsOn: ["a"] }),
        task("b", { fileScopes: ["src/app.ts"], dependsOn: ["mid"] }),
      ]),
    );
    expect(transitive.ok).toBe(true);
  });
});
