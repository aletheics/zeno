import { Check, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Task, TaskPlan } from "@zeno/contracts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { t } from "@/lib/i18n.ts";
import { computeTaskDagLayers } from "../../lib/task-dag.ts";
import { cn } from "@/lib/utils.ts";
import { useShellStore } from "../../store/shell-store.ts";
import { useOrchestratorStore } from "../../store/orchestrator-store.ts";
import {
  AGENT_ROLE_KEY,
  PLAN_STATUS_KEY,
  PRIORITY_KEY,
  TASK_RETRYABLE,
  TASK_STATUS_KEY,
  TASK_STATUS_TONE,
} from "./labels.ts";
import { OrchestratorPage, StatusPill } from "./OrchestratorPage.tsx";

function TaskCard({ task, locale }: { task: Task; locale: "zh" | "en" }) {
  const loading = useOrchestratorStore((s) => s.loading);
  const retryTask = useOrchestratorStore((s) => s.retryTask);
  const cancelTask = useOrchestratorStore((s) => s.cancelTask);
  const terminal = task.status === "completed" || task.status === "cancelled";
  return (
    <Card size="sm" className="gap-2 px-4 py-3" data-testid={`task-card-${task.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {task.title}
        </span>
        <StatusPill
          label={t(locale, TASK_STATUS_KEY[task.status])}
          className={TASK_STATUS_TONE[task.status]}
        />
        <StatusPill
          label={t(locale, PRIORITY_KEY[task.priority])}
          className="border-border bg-muted text-muted-foreground"
        />
        {task.suggestedAgentRole ? (
          <StatusPill
            label={t(locale, AGENT_ROLE_KEY[task.suggestedAgentRole])}
            className="border-border bg-muted text-muted-foreground"
          />
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{task.description}</p>
      {task.dependsOn.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
          <span>{t(locale, "tasks.dependsOn")}:</span>
          {task.dependsOn.map((dep) => (
            <span key={dep} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
              {dep}
            </span>
          ))}
        </div>
      ) : null}
      {task.acceptanceCriteria.length > 0 ? (
        <div className="text-[11px] text-muted-foreground">
          <div className="mb-0.5 font-medium">{t(locale, "tasks.acceptance")}</div>
          <ul className="list-inside list-disc space-y-0.5">
            {task.acceptanceCriteria.map((criterion) => (
              <li key={criterion}>{criterion}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {task.workspaceRequirements ? (
        <div className="text-[11px] text-muted-foreground">
          <span className="font-medium">{t(locale, "tasks.workspace")}: </span>
          {task.workspaceRequirements}
        </div>
      ) : null}
      {!terminal || TASK_RETRYABLE.has(task.status) ? (
        <div className="flex items-center gap-1.5 pt-0.5">
          {TASK_RETRYABLE.has(task.status) ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={loading}
              onClick={() => void retryTask(task.id)}
              data-testid={`task-retry-${task.id}`}
            >
              <RotateCcw className="size-3" />
              {t(locale, "tasks.retry")}
            </Button>
          ) : null}
          {!terminal ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={loading}
              onClick={() => void cancelTask(task.id)}
              data-testid={`task-cancel-${task.id}`}
            >
              <X className="size-3" />
              {t(locale, "tasks.cancel")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function PlanDag({ tasks, locale }: { tasks: Task[]; locale: "zh" | "en" }) {
  const layers = useMemo(() => computeTaskDagLayers(tasks), [tasks]);
  if (tasks.length === 0) return null;
  const titleOf = (id: string) => tasks.find((task) => task.id === id)?.title ?? id;
  return (
    <section className="mb-5" data-testid="task-dag">
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {t(locale, "tasks.dag")}
      </h3>
      <div className="flex gap-3 overflow-x-auto pb-1">
        {layers.map((layer) => (
          <div key={layer.depth} className="flex shrink-0 flex-col gap-1.5">
            {layer.taskIds.map((id) => {
              const task = tasks.find((item) => item.id === id);
              return (
                <div
                  key={id}
                  className={cn(
                    "w-44 truncate rounded-md border px-2.5 py-1.5 text-xs",
                    task ? TASK_STATUS_TONE[task.status] : "border-border bg-muted",
                  )}
                  title={titleOf(id)}
                >
                  {titleOf(id)}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

function PlanActions({ plan, locale }: { plan: TaskPlan; locale: "zh" | "en" }) {
  const loading = useOrchestratorStore((s) => s.loading);
  const approvePlan = useOrchestratorStore((s) => s.approvePlan);
  const rejectPlan = useOrchestratorStore((s) => s.rejectPlan);
  if (plan.status !== "awaiting_approval") return null;
  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        size="sm"
        disabled={loading}
        onClick={() => void approvePlan(plan.id)}
        data-testid={`plan-approve-${plan.id}`}
      >
        <Check className="size-3.5" />
        {t(locale, "tasks.approve")}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={loading}
        onClick={() => void rejectPlan(plan.id)}
        data-testid={`plan-reject-${plan.id}`}
      >
        <X className="size-3.5" />
        {t(locale, "tasks.reject")}
      </Button>
    </div>
  );
}

export function TasksPage(): React.JSX.Element {
  const locale = useShellStore((s) => s.locale);
  const plans = useOrchestratorStore((s) => s.plans);
  const tasksByPlan = useOrchestratorStore((s) => s.tasksByPlan);
  const projects = useOrchestratorStore((s) => s.projects);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (selectedId && plans.some((plan) => plan.id === selectedId)) return;
    if (plans.length === 0) {
      setSelectedId(undefined);
      return;
    }
    const preferred =
      plans.find((plan) => plan.status === "awaiting_approval") ??
      plans.find((plan) => plan.status === "executing") ??
      plans[0];
    setSelectedId(preferred?.id);
  }, [plans, selectedId]);

  const plan = plans.find((item) => item.id === selectedId) ?? plans[0];
  const tasks = plan ? (tasksByPlan[plan.id] ?? []) : [];
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? id;

  return (
    <OrchestratorPage
      title={t(locale, "tasks.title")}
      subtitle={t(locale, "tasks.subtitle")}
      testId="tasks-page"
    >
      {plans.length === 0 ? (
        <p className="max-w-xl text-sm text-muted-foreground" data-testid="tasks-empty">
          {t(locale, "tasks.noPlans")}
        </p>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
          <aside className="flex min-w-0 flex-col gap-1.5" aria-label={t(locale, "tasks.selected")}>
            {plans.map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`plan-item-${item.id}`}
                data-active={item.id === plan?.id ? "true" : "false"}
                className={cn(
                  "flex w-full cursor-pointer flex-col gap-1 rounded-lg border px-3 py-2 text-left transition-colors",
                  item.id === plan?.id
                    ? "border-primary/40 bg-accent"
                    : "border-transparent hover:bg-accent/60",
                )}
                onClick={() => setSelectedId(item.id)}
              >
                <span className="truncate text-sm font-medium text-foreground">{item.goal}</span>
                <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <StatusPill
                    label={t(locale, PLAN_STATUS_KEY[item.status])}
                    className="border-border bg-muted text-muted-foreground"
                  />
                  <span className="truncate">{projectName(item.projectId)}</span>
                </span>
              </button>
            ))}
          </aside>

          {plan ? (
            <div className="min-w-0">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-foreground">{plan.goal}</h2>
                  <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                    <StatusPill
                      label={t(locale, PLAN_STATUS_KEY[plan.status])}
                      className="border-border bg-muted text-muted-foreground"
                    />
                    <span>{projectName(plan.projectId)}</span>
                    <span>
                      {t(locale, "home.tasks")} {tasks.length}
                    </span>
                  </div>
                </div>
                <PlanActions plan={plan} locale={locale} />
              </div>

              {tasks.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t(locale, "tasks.emptyPlan")}</p>
              ) : (
                <>
                  <PlanDag tasks={tasks} locale={locale} />
                  <div className="flex flex-col gap-2">
                    {tasks.map((task) => (
                      <TaskCard key={task.id} task={task} locale={locale} />
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : null}
        </div>
      )}
    </OrchestratorPage>
  );
}
