import { Bot } from "lucide-react";
import { Card } from "@/components/ui/card";
import { t } from "@/lib/i18n.ts";
import { useShellStore } from "../../store/shell-store.ts";
import { useOrchestratorStore } from "../../store/orchestrator-store.ts";
import { AGENT_ROLE_KEY } from "./labels.ts";
import { OrchestratorPage, StatusPill } from "./OrchestratorPage.tsx";

export function AgentsPage(): React.JSX.Element {
  const locale = useShellStore((s) => s.locale);
  const agents = useOrchestratorStore((s) => s.agents);
  return (
    <OrchestratorPage
      title={t(locale, "agents.title")}
      subtitle={t(locale, "agents.subtitle")}
      testId="agents-page"
    >
      {agents.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="agents-empty">
          {t(locale, "agents.empty")}
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {agents.map((agent) => (
            <Card
              key={agent.id}
              size="sm"
              className="gap-2 px-4 py-3"
              data-testid={`agent-card-${agent.id}`}
            >
              <div className="flex items-center gap-2">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-muted-foreground">
                  <Bot className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-foreground">{agent.name}</div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground">
                    {agent.id} · {agent.provider}
                  </div>
                </div>
                <StatusPill
                  label={t(locale, AGENT_ROLE_KEY[agent.role])}
                  className="border-primary/30 bg-primary/10 text-primary"
                />
              </div>
              {agent.capabilities.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                  <span>{t(locale, "agents.capabilities")}:</span>
                  {agent.capabilities.map((capability) => (
                    <span
                      key={capability}
                      className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      {capability}
                    </span>
                  ))}
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </OrchestratorPage>
  );
}
