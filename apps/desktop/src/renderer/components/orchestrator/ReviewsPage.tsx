import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { t } from "@/lib/i18n.ts";
import { useShellStore } from "../../store/shell-store.ts";
import { useOrchestratorStore } from "../../store/orchestrator-store.ts";
import { APPROVAL_KIND_KEY, APPROVAL_STATUS_KEY } from "./labels.ts";
import { OrchestratorPage, StatusPill } from "./OrchestratorPage.tsx";

function approvalSummary(payload: unknown): string {
  if (typeof payload !== "object" || payload === null)
    return typeof payload === "string" ? payload : "";
  const record = payload as Record<string, unknown>;
  if (typeof record.goal === "string") return record.goal;
  if (typeof record.branch === "string") return record.branch;
  try {
    return JSON.stringify(payload).slice(0, 160);
  } catch {
    return "";
  }
}

function planIdFromApproval(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const planId = (payload as Record<string, unknown>).planId;
  return typeof planId === "string" ? planId : undefined;
}

export function ReviewsPage(): React.JSX.Element {
  const locale = useShellStore((s) => s.locale);
  const approvals = useOrchestratorStore((s) => s.approvals);
  const reviews = useOrchestratorStore((s) => s.reviews);
  const loading = useOrchestratorStore((s) => s.loading);
  const approvePlan = useOrchestratorStore((s) => s.approvePlan);
  const rejectPlan = useOrchestratorStore((s) => s.rejectPlan);
  const decideApproval = useOrchestratorStore((s) => s.decideApproval);

  const decide = (
    approvalId: string,
    kind: string,
    payload: unknown,
    decision: "approved" | "rejected",
  ) => {
    const planId = kind === "plan" ? planIdFromApproval(payload) : undefined;
    if (planId) {
      return decision === "approved" ? approvePlan(planId) : rejectPlan(planId);
    }
    return decideApproval(approvalId, decision);
  };

  return (
    <OrchestratorPage
      title={t(locale, "reviews.title")}
      subtitle={t(locale, "reviews.subtitle")}
      testId="reviews-page"
    >
      <section className="mb-7">
        <h2 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t(locale, "reviews.approvals")}
        </h2>
        {approvals.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-xs text-muted-foreground">
            {t(locale, "reviews.noApprovals")}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {approvals.map((approval) => {
              const pending = approval.status === "pending";
              return (
                <Card
                  key={approval.id}
                  size="sm"
                  className="gap-2 px-4 py-3"
                  data-testid={`approval-card-${approval.id}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-foreground">
                      {t(locale, APPROVAL_KIND_KEY[approval.kind])}
                    </span>
                    <StatusPill
                      label={t(locale, APPROVAL_STATUS_KEY[approval.status])}
                      className={
                        approval.status === "pending"
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-600"
                          : approval.status === "approved"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
                            : "border-border bg-muted text-muted-foreground"
                      }
                    />
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {approvalSummary(approval.payload)}
                    </span>
                    {pending ? (
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          disabled={loading}
                          onClick={() =>
                            void decide(approval.id, approval.kind, approval.payload, "approved")
                          }
                          data-testid={`approval-approve-${approval.id}`}
                        >
                          <Check className="size-3" />
                          {t(locale, "reviews.approve")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={loading}
                          onClick={() =>
                            void decide(approval.id, approval.kind, approval.payload, "rejected")
                          }
                          data-testid={`approval-reject-${approval.id}`}
                        >
                          <X className="size-3" />
                          {t(locale, "reviews.reject")}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t(locale, "reviews.reviews")}
        </h2>
        {reviews.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-xs text-muted-foreground">
            {t(locale, "reviews.noReviews")}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {reviews.map((review) => (
              <Card key={review.id} size="sm" className="gap-1 px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-foreground">{review.taskId}</span>
                  <StatusPill
                    label={review.status}
                    className="border-border bg-muted text-muted-foreground"
                  />
                </div>
                {review.summary ? (
                  <p className="text-xs text-muted-foreground">{review.summary}</p>
                ) : null}
              </Card>
            ))}
          </div>
        )}
      </section>
    </OrchestratorPage>
  );
}
