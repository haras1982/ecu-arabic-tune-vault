import { toast } from "sonner";
import type { ReactNode } from "react";
import { formatExplained, type ExplainedError } from "@/lib/ecu/errorMessages";

/** Three-part error block: what happened / why / next step. */
export function ErrorExplain({
  error,
  tone = "destructive",
  children,
}: {
  error: ExplainedError;
  tone?: "destructive" | "warning";
  children?: ReactNode;
}) {
  const color = tone === "warning" ? "text-warning-foreground" : "text-destructive";
  return (
    <div role="alert" data-testid="error-explain" className="space-y-2 text-sm">
      <div className={"text-lg font-bold " + color}>{error.what}</div>
      <p>
        <span className="font-semibold">السبب: </span>
        {error.why}
      </p>
      {children}
      <p>
        <span className="font-semibold">الإجراء التالي: </span>
        {error.next}
      </p>
    </div>
  );
}

/** Shows a three-part error as a toast (title = what happened; description = why + next step). */
export function toastExplained(error: ExplainedError) {
  const { title, description } = formatExplained(error);
  toast.error(title, { description, duration: 8000 });
}
