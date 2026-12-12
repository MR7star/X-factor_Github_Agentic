import { useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { AsyncButton } from "@/components/shared/async-button";
import { useInteractions } from "@/features/interactions/interaction-provider";

export function CopyButton({
  value,
  label,
  sessionId,
}: {
  value: string;
  label: string;
  sessionId: string;
}) {
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const pendingRef = useRef(false);
  const { notifyForSession } = useInteractions();

  async function copy() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setCopied(false);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(value);
      setCopied(true);
      notifyForSession(sessionId, {
        severity: "success",
        title: `${label} copied`,
        description: "The value was copied to your clipboard.",
      });
    } catch {
      notifyForSession(sessionId, {
        severity: "error",
        title: `Could not copy ${label.toLowerCase()}`,
        description: "Check clipboard permissions and try again.",
      });
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <AsyncButton
      type="button"
      variant="outline"
      size="sm"
      aria-label={`Copy ${label.toLowerCase()}`}
      pending={pending}
      pendingLabel="Copying…"
      onClick={() => void copy()}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {copied ? "Copied" : "Copy"}
    </AsyncButton>
  );
}
