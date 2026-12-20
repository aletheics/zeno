export interface TaskDagNode {
  id: string;
  dependsOn: readonly string[];
}

export interface TaskDagLayer {
  depth: number;
  taskIds: string[];
}

/**
 * Group tasks into dependency layers for a compact DAG view: layer 0 has no
 * dependencies, layer N depends only on tasks in lower layers. Cycles (which
 * the plan validator rejects) are broken defensively instead of hanging.
 */
export function computeTaskDagLayers(tasks: readonly TaskDagNode[]): TaskDagLayer[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  const depthOf = (id: string): number => {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let depth = 0;
    for (const dep of byId.get(id)?.dependsOn ?? []) {
      if (!byId.has(dep)) continue;
      depth = Math.max(depth, depthOf(dep) + 1);
    }
    visiting.delete(id);
    memo.set(id, depth);
    return depth;
  };

  const layers: string[][] = [];
  for (const task of tasks) {
    const depth = depthOf(task.id);
    while (layers.length <= depth) layers.push([]);
    layers[depth]!.push(task.id);
  }
  return layers.map((taskIds, depth) => ({ depth, taskIds }));
}
