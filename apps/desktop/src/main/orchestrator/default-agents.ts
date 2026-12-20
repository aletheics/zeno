import type { AgentRole } from "@zeno/contracts";
import type { OrchestratorStore } from "./store.ts";

export interface DefaultAgentDefinition {
  id: string;
  role: AgentRole;
  name: string;
  capabilities: string[];
}

/** The default Zeno development team roles, seeded once into the orchestrator DB. */
export const DEFAULT_AGENTS: readonly DefaultAgentDefinition[] = [
  { id: "manager", role: "manager", name: "Manager", capabilities: ["plan", "delegate", "review"] },
  { id: "planner", role: "planner", name: "Planner", capabilities: ["plan", "dag", "decompose"] },
  {
    id: "developer",
    role: "developer",
    name: "Developer",
    capabilities: ["read", "write", "edit", "bash"],
  },
  {
    id: "reviewer",
    role: "reviewer",
    name: "Reviewer",
    capabilities: ["read", "review", "diff"],
  },
  { id: "tester", role: "tester", name: "Tester", capabilities: ["bash", "test", "verify"] },
];

export function ensureDefaultAgents(store: OrchestratorStore): void {
  for (const agent of DEFAULT_AGENTS) {
    if (!store.getAgent(agent.id)) {
      store.createAgent({
        id: agent.id,
        role: agent.role,
        name: agent.name,
        capabilities: [...agent.capabilities],
      });
    }
  }
}
