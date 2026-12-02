import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Bell,
  Cpu,
  FileCog,
  GitCompare,
  LayoutDashboard,
  Library,
  ScrollText,
  Settings,
  Search,
  ShieldCheck,
  Upload,
  PanelRightClose,
  PanelRightOpen,
  ListChecks,
  Lock,
  KeyRound,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useEcu } from "@/lib/ecu/store";
import { Mono } from "./ui";
import { useLicense } from "@/components/license/LicenseGate";
import { describeStatus } from "@/components/settings/AccountSections";
import { lockApp, useWorkshopName } from "@/lib/app/prefs";

/** Locks the app behind the PIN, or sends the user to Settings when no PIN is set yet. */
function useLock() {
  const navigate = useNavigate();
  return () => {
    if (!lockApp()) {
      toast.info("لا يوجد رمز سري. فعّله من الإعدادات أولاً.");
      void navigate({ to: "/settings" });
    }
  };
}

const NAV = [
  { to: "/", label: "لوحة التحكم", icon: LayoutDashboard },
  { to: "/processor", label: "معالجة ملفات BIN", icon: FileCog },
  { to: "/library", label: "مكتبة السوفت وير", icon: Library },
  { to: "/compare", label: "مقارنة الملفات", icon: GitCompare },
  { to: "/compatibility", label: "فحص التوافق", icon: ShieldCheck },
  { to: "/profiles", label: "قواعد المعالجة", icon: ListChecks },
  { to: "/ecu-types", label: "إدارة أنواع ECU", icon: Cpu },
  { to: "/logs", label: "سجل العمليات", icon: ScrollText },
  { to: "/audit", label: "سجل التدقيق", icon: ScrollText },
  { to: "/settings", label: "الإعدادات وبنية المحرك", icon: Settings },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const name = useWorkshopName();
  const lock = useLock();
  return (
    <div dir="rtl" className="flex min-h-screen bg-background font-sans text-foreground">
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col bg-navy text-navy-foreground transition-all md:flex",
          collapsed ? "w-[72px]" : "w-64",
        )}
      >
        <div className="flex h-16 items-center gap-3 border-b border-navy-border px-4">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
            <Cpu className="h-5 w-5" />
          </div>
          {!collapsed && (
            <div className="truncate text-sm font-bold tracking-tight" title={name}>
              {name}
            </div>
          )}
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {NAV.map((n) => {
            const active = n.to === "/" ? path === "/" : path.startsWith(n.to);
            return (
              <Link
                key={n.to}
                to={n.to}
                title={n.label}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-navy-muted hover:bg-navy-border hover:text-navy-foreground",
                )}
              >
                <n.icon className="h-5 w-5 shrink-0" />
                {!collapsed && n.label}
              </Link>
            );
          })}
        </nav>
        <button
          onClick={lock}
          title="قفل البرنامج"
          className="mx-3 flex items-center justify-center gap-2 rounded-lg bg-navy-border py-2 text-xs font-semibold text-navy-foreground hover:bg-primary hover:text-primary-foreground"
        >
          <Lock className="h-4 w-4" />
          {!collapsed && "قفل / تسجيل الخروج"}
        </button>
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="m-3 flex items-center justify-center gap-2 rounded-lg py-2 text-xs text-navy-muted hover:bg-navy-border"
        >
          {collapsed ? (
            <PanelRightOpen className="h-4 w-4" />
          ) : (
            <>
              <PanelRightClose className="h-4 w-4" /> طي القائمة
            </>
          )}
        </button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <nav className="flex gap-1 overflow-x-auto bg-navy px-3 pb-2 md:hidden">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              className="whitespace-nowrap rounded-md px-3 py-1.5 text-xs text-navy-muted"
              activeProps={{ className: "bg-primary !text-primary-foreground" }}
              activeOptions={{ exact: n.to === "/" }}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <main className="flex-1 p-4 md:p-8">{children}</main>
      </div>
    </div>
  );
}

function TopBar() {
  const { software, ecuTypes, logs } = useEcu();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        document.getElementById("global-search")?.focus();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const r: { label: string; sub: string; go(): void }[] = [];
    software
      .filter(
        (x) =>
          x.softwareNumber.toLowerCase().includes(s) ||
          x.original?.fileName.toLowerCase().includes(s) ||
          x.modified?.fileName.toLowerCase().includes(s),
      )
      .forEach((x) =>
        r.push({
          label: x.softwareNumber,
          sub: "سوفت وير · " + (ecuTypes.find((e) => e.id === x.ecuTypeId)?.code ?? ""),
          go: () => navigate({ to: "/library", search: { q: x.softwareNumber } }),
        }),
      );
    ecuTypes
      .filter((e) => e.code.toLowerCase().includes(s))
      .forEach((e) =>
        r.push({
          label: e.code,
          sub: "نوع ECU · " + e.manufacturer,
          go: () => navigate({ to: "/ecu-types", search: { open: e.id } }),
        }),
      );
    logs
      .filter((l) => l.fileName.toLowerCase().includes(s))
      .slice(0, 4)
      .forEach((l) =>
        r.push({
          label: l.fileName,
          sub: "سجل عملية",
          go: () => navigate({ to: "/logs", search: { q: l.fileName } }),
        }),
      );
    return r.slice(0, 10);
  }, [q, software, ecuTypes, logs, navigate]);
  const name = useWorkshopName();
  const lock = useLock();
  const { info } = useLicense();
  const status = describeStatus(info);
  const today = logs.filter((l) => Date.now() - +new Date(l.createdAt) < 86400_000).length;
  return (
    <header className="sticky top-0 z-40 flex h-16 items-center gap-3 border-b border-navy-border bg-navy px-4 text-navy-foreground md:px-6">
      <div className="max-w-[9rem] shrink-0 truncate text-sm font-bold" title={name}>
        {name}
      </div>
      <div className="relative max-w-xl flex-1">
        <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-navy-muted" />
        <input
          id="global-search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="بحث برقم Software أو نوع ECU أو اسم الملف…"
          className="w-full rounded-lg border border-navy-border bg-navy-border/60 py-2 pe-16 ps-9 text-sm text-navy-foreground placeholder:text-navy-muted outline-none focus:border-primary"
        />
        <kbd
          dir="ltr"
          className="absolute left-2 top-1/2 -translate-y-1/2 rounded border border-navy-border px-1.5 font-mono text-[10px] text-navy-muted"
        >
          Ctrl K
        </kbd>
        {open && results.length > 0 && (
          <div className="absolute inset-x-0 top-full mt-2 overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-xl">
            {results.map((r, i) => (
              <button
                key={i}
                onMouseDown={() => {
                  r.go();
                  setQ("");
                }}
                className="flex w-full items-center justify-between px-4 py-2.5 text-start hover:bg-muted"
              >
                <Mono className="font-semibold">{r.label}</Mono>
                <span className="text-xs text-muted-foreground">{r.sub}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="ms-auto flex items-center gap-2">
        <span className="hidden items-center gap-1.5 rounded-full bg-success/20 px-3 py-1 text-xs font-semibold text-success-light sm:inline-flex">
          <span className="h-2 w-2 rounded-full bg-success-light" />
          النظام يعمل
        </span>
        <Link
          to="/settings"
          hash="license"
          title={status.detail}
          className="hidden items-center gap-1.5 rounded-full bg-navy-border px-3 py-1 text-xs font-semibold text-navy-foreground hover:bg-primary hover:text-primary-foreground lg:inline-flex"
        >
          <KeyRound className="h-3.5 w-3.5" />
          {status.label}
        </Link>
        <Link
          to="/processor"
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          <Upload className="h-4 w-4" />
          <span className="hidden sm:inline">
            رفع ملف <Mono>.BIN</Mono>
          </span>
        </Link>
        <Link
          to="/logs"
          className="relative rounded-lg p-2 text-navy-muted hover:bg-navy-border"
          aria-label="الإشعارات"
        >
          <Bell className="h-5 w-5" />
          {today > 0 && (
            <span className="absolute -top-0.5 -left-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
              {today}
            </span>
          )}
        </Link>
        <button
          onClick={lock}
          title="قفل البرنامج"
          aria-label="قفل / تسجيل الخروج"
          className="inline-flex items-center gap-1.5 rounded-lg p-2 text-navy-muted hover:bg-navy-border hover:text-navy-foreground"
        >
          <Lock className="h-5 w-5" />
          <span className="hidden text-xs font-semibold xl:inline">قفل</span>
        </button>
      </div>
    </header>
  );
}
