import {
  Ban,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CirclePause,
  CircleX,
  Clock3,
  LoaderCircle,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";

export type StatusKind = "execution" | "approval" | "verification";
export type StatusTone = "neutral" | "info" | "warning" | "success" | "danger";
export type StatusPresentation = {
  label: string;
  description: string;
  tone: StatusTone;
  icon: LucideIcon;
};

const definitions: Record<StatusKind, Record<string, StatusPresentation>> = {
  execution: {
    RUNNING: {
      label: "Running",
      description: "The request is being processed.",
      tone: "info",
      icon: LoaderCircle,
    },
    PAUSED_FOR_APPROVAL: {
      label: "Paused for approval",
      description:
        "The operation is paused until an approval is resolved and the customer resumes it.",
      tone: "warning",
      icon: CirclePause,
    },
    COMPLETED: {
      label: "Completed",
      description: "The operation completed.",
      tone: "success",
      icon: CircleCheck,
    },
    FAILED: {
      label: "Failed",
      description: "The operation failed.",
      tone: "danger",
      icon: CircleX,
    },
    NEEDS_CLARIFICATION: {
      label: "Needs clarification",
      description: "More information is needed to continue.",
      tone: "warning",
      icon: CircleAlert,
    },
    REQUIRES_APPROVAL: {
      label: "Requires approval",
      description: "A human approval decision is required.",
      tone: "warning",
      icon: Clock3,
    },
    UNRESOLVED: {
      label: "Unresolved",
      description: "The request could not be resolved.",
      tone: "danger",
      icon: CircleAlert,
    },
    LIMIT_REACHED: {
      label: "Limit reached",
      description: "The request reached an execution limit.",
      tone: "warning",
      icon: CircleAlert,
    },
    ESCALATED: {
      label: "Escalated",
      description: "The request needs human review.",
      tone: "warning",
      icon: CircleAlert,
    },
    CANCELLED: {
      label: "Cancelled",
      description: "The operation was cancelled.",
      tone: "neutral",
      icon: Ban,
    },
  },
  approval: {
    PENDING: {
      label: "Pending",
      description: "An approval decision is pending.",
      tone: "warning",
      icon: Clock3,
    },
    APPROVED: {
      label: "Approved",
      description:
        "The requested operation was approved; execution may still require customer resumption.",
      tone: "success",
      icon: ShieldCheck,
    },
    REJECTED: {
      label: "Rejected",
      description: "The requested operation was rejected.",
      tone: "danger",
      icon: CircleX,
    },
    EXPIRED: {
      label: "Expired",
      description: "The approval request expired before a decision.",
      tone: "neutral",
      icon: Clock3,
    },
    CONSUMED: {
      label: "Consumed",
      description: "The approval was used by its operation.",
      tone: "info",
      icon: CircleCheck,
    },
    CANCELLED: {
      label: "Cancelled",
      description: "The approval request was cancelled.",
      tone: "neutral",
      icon: Ban,
    },
  },
  verification: {
    VERIFIED: {
      label: "Verified",
      description: "Independent checks confirmed the recorded outcome.",
      tone: "success",
      icon: ShieldCheck,
    },
    FAILED: {
      label: "Failed",
      description: "Independent checks found the outcome did not match expectations.",
      tone: "danger",
      icon: CircleX,
    },
    INCONCLUSIVE: {
      label: "Inconclusive",
      description: "The outcome could not be independently confirmed.",
      tone: "warning",
      icon: CircleAlert,
    },
    NOT_APPLICABLE: {
      label: "Not applicable",
      description: "No independent verification applies to this outcome.",
      tone: "neutral",
      icon: CircleHelp,
    },
  },
};

export function getStatusPresentation(kind: StatusKind, status: string): StatusPresentation {
  const normalized = status.trim().toUpperCase();
  return (
    definitions[kind][normalized] ?? {
      label: normalized ? `Unknown status (${normalized})` : "Unknown status",
      description: "This status is not recognized by the current interface.",
      tone: "neutral",
      icon: CircleHelp,
    }
  );
}
