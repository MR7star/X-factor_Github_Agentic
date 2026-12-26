import {
  ArrowRight,
  ClipboardList,
  FileSearch,
  Fingerprint,
  LifeBuoy,
  ShieldCheck,
} from "lucide-react";
import { Link } from "react-router";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/features/auth/auth-context";

const panelStyle = "min-w-0 border-t border-border py-5";

export default function HelpPage() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  const customer = state.account.role === "CUSTOMER";
  const history = customer ? "/requests" : "/executions";
  const steps = customer
    ? [
        {
          title: "Describe the problem",
          detail:
            "Open New Resolution and tell us what happened. Include your order number or other relevant details.",
        },
        {
          title: "Review and submit",
          detail:
            "Check your request before submitting it. Submit once and wait for the recorded result.",
        },
        {
          title: "Follow your request",
          detail:
            "Open My Execution History to check the status, next steps and available evidence.",
        },
      ]
    : [
        {
          title: "Find the execution",
          detail: "Open Execution History and select a record within your authorized scope.",
        },
        {
          title: "Review the evidence",
          detail:
            "Read the request, policy evidence and any recorded verification before deciding what to do.",
        },
        {
          title: "Handle approvals",
          detail:
            "Review eligible requests in the Human Approval Center. The customer resumes an approved request.",
        },
      ];
  return (
    <PageContainer>
      <PageHeader
        section="Guidance"
        title="Help Center"
        description={
          customer
            ? "Find out how to get help with an order, track your requests and understand the results."
            : "Find guidance for reviewing requests, approvals and recorded evidence."
        }
      />
      <div className="grid min-w-0 gap-6">
        <PageSection
          title={customer ? "Get help with an issue" : "Review resolution activity"}
          description={
            customer
              ? "Start here if you need help with a delivery, a damaged product, an order or a payment."
              : "Review the requests you are authorized to inspect."
          }
          className="min-w-0 border-y border-border py-6"
          actions={
            <Button asChild>
              <Link to={customer ? "/resolution" : history}>
                {customer ? "New Resolution" : "Open Execution History"}{" "}
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          }
        >
          <ol className="grid gap-3 sm:grid-cols-3">
            {steps.map(({ title, detail }, index) => (
              <li key={title} className="grid content-start gap-2 py-2 sm:pe-5">
                <span className="grid size-6 place-items-center rounded-full border border-input text-xs font-medium tabular-nums">
                  {index + 1}
                </span>
                <h3 className="text-sm font-semibold">{title}</h3>
                <p className="text-sm leading-6 text-muted-foreground">{detail}</p>
              </li>
            ))}
          </ol>
        </PageSection>

        <PageSection
          title="Where to look"
          description="Use these pages to find the information you need."
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              {
                icon: ClipboardList,
                label: "Execution History",
                path: history,
                detail:
                  "See previous requests and their current status. Search and filters apply to the page you have loaded.",
              },
              {
                icon: ShieldCheck,
                label: "Verification Center",
                path: "/verification",
                detail:
                  "Check whether the recorded operation was independently verified, failed verification, or remains uncertain.",
              },
              {
                icon: Fingerprint,
                label: "Audit Center",
                path: "/audit",
                detail:
                  "See the recorded sequence of actions and decisions for a selected execution.",
              },
              {
                icon: FileSearch,
                label: "Policy Intelligence",
                path: "/policies",
                detail: "Find policy documents and evidence relevant to your request.",
              },
            ].map(({ icon: Icon, label, path, detail }) => (
              <Link
                key={path}
                aria-label={label}
                to={path}
                className="group grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:bg-accent focus-visible:outline-2 sm:p-5"
              >
                <span className="grid size-10 place-items-center rounded-lg border border-border bg-secondary">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                <span className="grid gap-1">
                  <span className="font-semibold">{label}</span>
                  <span className="text-sm leading-6 text-muted-foreground">{detail}</span>
                </span>
                <ArrowRight
                  aria-hidden="true"
                  className="mt-1 size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                />
              </Link>
            ))}
          </div>
        </PageSection>

        <PageSection
          title="Understand your request status"
          description="Know what to do next when you open an execution."
          className={panelStyle}
        >
          <dl className="grid gap-0 divide-y divide-border text-sm">
            <div className="grid gap-2 py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <dt className="font-medium">Awaiting approval</dt>
              <dd className="leading-6 text-muted-foreground">
                {customer ? (
                  "You cannot approve your own request. Wait for an authorized approver. Once approved, use the resume action in the execution record. You can cancel while the request is eligible."
                ) : (
                  <>
                    Review eligible requests in the{" "}
                    <Link
                      to="/approvals"
                      className="font-medium text-primary underline underline-offset-4"
                    >
                      Human Approval Center
                    </Link>
                    . Approval alone does not resume an execution; the customer resumes or cancels
                    it when eligible.
                  </>
                )}
              </dd>
            </div>
            <div className="grid gap-2 py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <dt className="font-medium">Needs clarification</dt>
              <dd className="leading-6 text-muted-foreground">
                Read the request outcome to see what information is missing before you try again.
              </dd>
            </div>
            <div className="grid gap-2 py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <dt className="font-medium">Completed</dt>
              <dd className="leading-6 text-muted-foreground">
                The execution has finished. Completion does not automatically mean verified success.
                Check its verification outcome.
              </dd>
            </div>
            <div className="grid gap-2 py-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <dt className="font-medium">Failed, cancelled or uncertain</dt>
              <dd className="leading-6 text-muted-foreground">
                Check your execution, audit and any affected order or payment before submitting
                again. A missing response, cancellation or verification failure does not guarantee
                that no earlier action occurred.
              </dd>
            </div>
          </dl>
        </PageSection>
        <PageSection title="Account and support" className={panelStyle}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 flex-[1_1_18rem] gap-3">
              <LifeBuoy
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 text-muted-foreground"
              />
              <p className="text-sm leading-6 text-muted-foreground">
                For access issues or password changes, contact your organization’s administrator. In
                Settings, you can review your account, change the appearance and check service
                status.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link to="/settings">
                Open Settings <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </div>
          <p className="mt-4 border-t border-border pt-4 text-xs leading-5 text-muted-foreground">
            In DEMO mode, reasoning and workflow records are simulated. Live provider availability
            must be confirmed separately; a selected LIVE mode alone does not prove connectivity.
          </p>
        </PageSection>
      </div>
    </PageContainer>
  );
}
