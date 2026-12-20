import { describe, expect, it } from "vite-plus/test";
import { openOrchestratorDatabase } from "./db/database.ts";
import { DEFAULT_AGENTS, ensureDefaultAgents } from "./default-agents.ts";
import { OrchestratorStore } from "./store.ts";

describe("ensureDefaultAgents", () => {
  it("seeds each default role once and is idempotent", () => {
    const db = openOrchestratorDatabase(":memory:");
    const store = new OrchestratorStore(db);
    ensureDefaultAgents(store);
    ensureDefaultAgents(store);
    const agents = store.listAgents();
    expect(agents.map((agent) => agent.id).sort()).toEqual(
      DEFAULT_AGENTS.map((agent) => agent.id).sort(),
    );
    expect(agents.every((agent) => agent.provider === "pi")).toBe(true);
    db.close();
  });
});
