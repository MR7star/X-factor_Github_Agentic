import { Link } from "react-router";
import { PageContainer, PageHeader, PageSection } from "@/components/layout/page-layout";
import { useAuth } from "@/features/auth/auth-context";

export default function HelpPage() {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  const role = state.account.role;
  const customer = role === "CUSTOMER";
  return (
    <PageContainer>
      <PageHeader
        section="Guidance"
        title="Help Center"
        description="How to use the supported X-Factor workspaces and interpret recorded outcomes."
      />
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <PageSection
          title="What X-Factor does"
          description="X-Factor helps inspect enterprise records, policy evidence, resolution requests, human decisions and independent verification."
        >
          <p className="text-sm">
            The interface shows persisted records available to your role. DEMO mode uses simulated
            reasoning and fictional workflow data; it does not make a real provider or payment
            transaction. A selected LIVE mode alone does not prove a provider is connected or
            available.
          </p>
        </PageSection>
        <PageSection
          title={customer ? "Request a resolution" : "Review resolution activity"}
          description={
            customer
              ? "Customers can submit a request about records linked to their account."
              : "Operators can inspect executions within their assigned or administrative scope."
          }
        >
          {customer ? (
            <p className="text-sm">
              Open{" "}
              <Link className="text-primary underline" to="/resolution">
                New Resolution
              </Link>
              , describe the issue, and submit once. If the result is uncertain, inspect the
              execution before trying again so an operation is not duplicated.
            </p>
          ) : (
            <p className="text-sm">
              Open{" "}
              <Link className="text-primary underline" to="/executions">
                Execution History
              </Link>{" "}
              to inspect authorized records. Submitting a customer's request or approving your own
              request is not part of this operator workflow.
            </p>
          )}
        </PageSection>
        <PageSection
          title="Human approval"
          description="A paused execution needs a separate human decision before an approved operation can continue."
        >
          {customer ? (
            <p className="text-sm">
              You cannot approve your own request. Check its approval status in execution detail.
              Once an authorized approver grants it, use the customer resume action to continue. You
              may cancel while the request remains eligible; cancellation does not prove no earlier
              operation occurred.
            </p>
          ) : (
            <p className="text-sm">
              Use the{" "}
              <Link className="text-primary underline" to="/approvals">
                Human Approval Center
              </Link>{" "}
              for decisions you are authorized to make. Approval itself does not resume an execution
              or prove the operation was verified. Customers perform their own eligible resume or
              cancellation actions.
            </p>
          )}
        </PageSection>
        <PageSection
          title="History, verification and audit"
          description="Each workspace answers a different question using persisted data."
        >
          <ul className="list-disc space-y-2 ps-5 text-sm">
            <li>
              <Link className="text-primary underline" to={customer ? "/requests" : "/executions"}>
                Execution History
              </Link>{" "}
              lists authorized executions; search and filters cover loaded pages.
            </li>
            <li>
              <Link className="text-primary underline" to="/verification">
                Verification Center
              </Link>{" "}
              shows recorded attempts for one execution. Verified, failed, inconclusive and not
              applicable are distinct outcomes. Completion does not automatically mean verified
              success.
            </li>
            <li>
              <Link className="text-primary underline" to="/audit">
                Audit Center
              </Link>{" "}
              shows recorded events for one execution, in sequence order. A tool invocation does not
              prove a committed operation.
            </li>
          </ul>
        </PageSection>
        <PageSection
          title="When an outcome is uncertain"
          description="A lost response or interrupted workflow can leave the actual enterprise outcome unknown."
        >
          <p className="text-sm">
            Reconcile the execution, approval, audit and relevant enterprise records before
            retrying. A 503 or missing response is not proof that an operation failed. Verification
            failure also does not prove that no operation happened.
          </p>
        </PageSection>
        <PageSection
          title="Available preferences"
          description="Your account identity and appearance choice are visible in Settings."
        >
          <p className="text-sm">
            Open{" "}
            <Link className="text-primary underline" to="/settings">
              Settings
            </Link>{" "}
            to review your role, switch theme and check service readiness. Password changes and
            server-managed preference saves are unavailable.
          </p>
        </PageSection>
      </div>
    </PageContainer>
  );
}
