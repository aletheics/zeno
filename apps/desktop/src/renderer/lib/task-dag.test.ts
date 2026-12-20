import { describe, expect, it } from "vite-plus/test";
import { computeTaskDagLayers } from "./task-dag.ts";

describe("computeTaskDagLayers", () => {
  it("groups a chain into increasing layers", () => {
    const layers = computeTaskDagLayers([
      { id: "c", dependsOn: ["b"] },
      { id: "a", dependsOn: [] },
      { id: "b", dependsOn: ["a"] },
    ]);
    expect(layers).toEqual([
      { depth: 0, taskIds: ["a"] },
      { depth: 1, taskIds: ["b"] },
      { depth: 2, taskIds: ["c"] },
    ]);
  });

  it("puts independent tasks in layer 0 and joins dependencies at the deepest layer", () => {
    const layers = computeTaskDagLayers([
      { id: "a", dependsOn: [] },
      { id: "b", dependsOn: [] },
      { id: "c", dependsOn: ["a", "b"] },
      { id: "d", dependsOn: ["a"] },
    ]);
    expect(layers[0]?.taskIds).toEqual(["a", "b"]);
    expect(layers[1]?.taskIds).toEqual(["c", "d"]);
  });

  it("ignores unknown dependencies and survives cycles", () => {
    expect(computeTaskDagLayers([{ id: "a", dependsOn: ["missing"] }])).toEqual([
      { depth: 0, taskIds: ["a"] },
    ]);
    const cyclic = computeTaskDagLayers([
      { id: "a", dependsOn: ["b"] },
      { id: "b", dependsOn: ["a"] },
    ]);
    expect(cyclic.reduce((sum, layer) => sum + layer.taskIds.length, 0)).toBe(2);
  });
});
