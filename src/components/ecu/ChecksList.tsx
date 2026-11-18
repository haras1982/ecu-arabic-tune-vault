import { CheckCircle2, CircleSlash, Info } from "lucide-react";
import type { TransferCheck } from "@/services/ecuTypes";

/** Every check with its status and reason — shows exactly why a file is accepted or rejected. */
export function ChecksList({ checks }: { checks: TransferCheck[] }) {
  return (
    <ul className="mt-4 space-y-2 text-sm">
      {checks.map((c) => (
        <li key={c.id} className="flex gap-2 rounded-lg border border-border bg-card p-2.5">
          {c.status === "pass" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
          ) : c.status === "fail" ? (
            <CircleSlash className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          <div className="min-w-0">
            <div className="font-semibold">{c.label}</div>
            <div className="break-words text-xs text-muted-foreground">{c.detail}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
