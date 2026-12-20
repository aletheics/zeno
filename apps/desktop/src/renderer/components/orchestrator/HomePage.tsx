import { ArrowRight, CheckCircle2, ClipboardList, FolderGit2, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { t } from "@/lib/i18n.ts";
import { cn } from "@/lib/utils.ts";
import { useShellStore } from "../../store/shell-store.ts";
import { useOrchestratorStore } from "../../store/orchestrator-store.ts";
import { APPROVAL_KIND_KEY, PLAN_STATUS_KEY, TASK_STATUS_KEY } from "./labels.ts";
import { OrchestratorPage, StatusPill } from "./OrchestratorPage.tsx";

export function HomePage({
  onOpenTasks,
  onOpenReviews,
}: {
  onOpenTasks: () => void;
  onOpenReviews: () => void;
}): React.JSX.Element {
  const locale = useShellStore((s) => s.locale);
  const projects = useOrchestratorStore((s) => s.projects);
  const plans = useOrchestratorStore((s) => s.plans);
  const tasksByPlan = useOrchestratorStore((s) => s.tasksByPlan);
  const approvals = useOrchestratorStore((s) => s.approvals);
  const agents = useOrchestratorStore((s) => s.agents);

  const allTasks = Object.values(tasksByPlan).flat();
  const pendingApprovals = approvals.filter((approval) => approval.status === "pending");
  const activePlans = plans.filter(
    (plan) =>
      plan.status === "awaiting_approval" ||
      plan.status === "approved" ||
      plan.status === "executing",
  );
  const projectName = (projectId: string) =>
    projects.find((project) => project.id === projectId)?.name ?? projectId;

  const metrics = [
    { label: t(locale, "home.projects"), value: projects.length, icon: FolderGit2 },
    { label: t(locale, "home.plans"), value: plans.length, icon: ClipboardList },
    { label: t(locale, "home.tasks"), value: allTasks.length, icon: CheckCircle2 },
    { label: t(locale, "home.agents"), value: agents.length, icon: ClipboardList },
    {
      label: t(locale, "home.pendingApprovals"),
      value: pendingApprovals.length,
      icon: ShieldAlert,
    },
  ];

  return (
    <OrchestratorPage
      title={t(locale, "home.title")}
      subtitle={t(locale, "home.subtitle")}
      testId="home-page"
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {metrics.map((metric) => (
          <Card key={metric.label} size="sm" className="gap-1 px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <metric.icon className="size-3.5" />
              <span className="truncate">{metric.label}</span>
            </div>
            <div className="text-2xl font-semibold text-foreground">{metric.value}</div>
          </Card>
        ))}
      </div>

      {projects.length === 0 && plans.length === 0 ? (
        <p className="mt-6 max-w-xl text-sm text-muted-foreground" data-testid="home-empty">
          {t(locale, "home.noProjects")}
        </p>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="min-w-0">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {t(locale, "home.activePlan")}
            </h2>
            <Button type="button" variant="ghost" size="xs" onClick={onOpenTasks}>
              {t(locale, "nav.tasks")}
              <ArrowRight className="size-3" />
            </Button>
          </div>
          {activePlans.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-6 text-xs text-muted-foreground">
              {t(locale, "tasks.noPlans")}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {activePlans.slice(0, 6).map((plan) => {
                const tasks = tasksByPlan[plan.id] ?? [];
                const completed = tasks.filter((task) => task.status === "completed").length;
                return (
                  <Card key={plan.id} size="sm" className="gap-2 px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-foreground">
                          {plan.goal}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-muted-foreground">
                          {projectName(plan.projectId)}
                        </div>
                      </div>
                      <StatusPill
                        label={t(locale, PLAN_STATUS_KEY[plan.status])}
                        className="border-primary/30 bg-primary/10 text-primary"
                      />
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                      <span>
                        {t(locale, "home.tasks")} {completed}/{tasks.length}
                      </span>
                      {tasks
                        .filter((task) => task.status === "running" || task.status === "ready")
                        .slice(0, 3)
                        .map((task) => (
                          <StatusPill
                            key={task.id}
                            label={`${task.title} · ${t(locale, TASK_STATUS_KEY[task.status])}`}
                            className="border-border bg-muted text-muted-foreground"
                          />
                        ))}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        <section className="min-w-0">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {t(locale, "home.pendingApprovals")}
            </h2>
            <Button type="button" variant="ghost" size="xs" onClick={onOpenReviews}>
              {t(locale, "nav.reviews")}
              <ArrowRight className="size-3" />
            </Button>
          </div>
          {pendingApprovals.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-6 text-xs text-muted-foreground">
              {t(locale, "reviews.noApprovals")}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {pendingApprovals.slice(0, 6).map((approval) => (
                <Card key={approval.id} size="sm" className="gap-1 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-foreground">
                      {t(locale, APPROVAL_KIND_KEY[approval.kind])}
                    </span>
                    <StatusPill
                      label={t(locale, "approvalStatus.pending")}
                      className={cn("border-amber-500/30 bg-amber-500/10 text-amber-600")}
                    />
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {approval.taskId ?? approval.id}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
      </div>
    </OrchestratorPage>
  );
}
