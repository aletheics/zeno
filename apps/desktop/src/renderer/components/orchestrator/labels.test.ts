import { describe, expect, it } from "vite-plus/test";
import { messages } from "../../lib/i18n.ts";
import {
  AGENT_ROLE_KEY,
  APPROVAL_KIND_KEY,
  APPROVAL_STATUS_KEY,
  PLAN_STATUS_KEY,
  PRIORITY_KEY,
  TASK_STATUS_KEY,
} from "./labels.ts";

describe("orchestrator label maps", () => {
  it("reference keys that exist in both locale tables", () => {
    const keys = [
      ...Object.values(TASK_STATUS_KEY),
      ...Object.values(PRIORITY_KEY),
      ...Object.values(PLAN_STATUS_KEY),
      ...Object.values(AGENT_ROLE_KEY),
      ...Object.values(APPROVAL_KIND_KEY),
      ...Object.values(APPROVAL_STATUS_KEY),
    ];
    for (const key of keys) {
      expect(messages.zh[key], `zh missing ${key}`).toBeTruthy();
      expect(messages.en[key], `en missing ${key}`).toBeTruthy();
    }
  });
});
