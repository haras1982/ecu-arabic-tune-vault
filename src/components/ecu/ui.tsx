import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { LogResult } from "@/services/ecuTypes";

export const Mono = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span dir="ltr" className={cn("font-mono text-[0.85em] tabular-nums break-all", className)}>
    {children}
  </span>
);

export function Card({
  children,
  className,
  "data-testid": testId,
}: {
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <div
      data-testid={testId}
      className={cn(
        "rounded-xl border border-border bg-card shadow-[var(--shadow-card)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Btn({
  variant = "primary",
  className,
  ...p
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "outline" | "ghost" | "danger" | "navy";
}) {
  const v = {
    primary: "bg-primary text-primary-foreground hover:bg-primary/90",
    navy: "bg-navy text-navy-foreground hover:bg-navy/90",
    outline: "border border-border bg-card text-foreground hover:bg-muted",
    ghost: "text-foreground hover:bg-muted",
    danger: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
  }[variant];
  return (
    <button
      {...p}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-45",
        v,
        className,
      )}
    />
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-semibold text-foreground">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full rounded-lg border border-input bg-card px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/25";

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
  side,
}: {
  open: boolean;
  onClose(): void;
  title: string;
  children: ReactNode;
  wide?: boolean;
  side?: boolean;
}) {
  if (!open) return null;
  return (
    <div
      className={cn(
        "fixed inset-0 z-50 flex bg-navy/50 backdrop-blur-[2px]",
        side ? "justify-start" : "items-center justify-center p-4",
      )}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "flex max-h-full flex-col bg-card shadow-2xl",
          side
            ? "h-full w-full max-w-xl"
            : cn("max-h-[90vh] w-full rounded-xl", wide ? "max-w-3xl" : "max-w-lg"),
        )}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-muted-foreground hover:bg-muted"
            aria-label="إغلاق"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

const RES: Record<LogResult, [string, string]> = {
  inspected: ["فحص المرجع فقط", "bg-muted text-muted-foreground border-border"],
  success: ["تم التعديل بنجاح", "bg-success/12 text-success border-success/30"],
  not_found: ["غير موجود بالمكتبة", "bg-warning/15 text-warning-foreground border-warning/40"],
  incompatible: ["غير متوافق - مرفوض", "bg-destructive/10 text-destructive border-destructive/30"],
  unrecognized: ["تعذر التعرف على الملف", "bg-muted text-muted-foreground border-border"],
};
export const ResultBadge = ({ r }: { r: LogResult }) => (
  <span
    className={cn(
      "inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold",
      RES[r][1],
    )}
  >
    {RES[r][0]}
  </span>
);

export function PageHeader({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted-foreground">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "UTC",
  });

export const formatPercent = (p: number) =>
  p === 0 ? "0%" : p < 0.001 ? "<0.001%" : p.toFixed(p < 1 ? 4 : 2) + "%";
