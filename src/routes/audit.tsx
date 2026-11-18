import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { useEcu } from "@/lib/ecu/store";
import { Btn, Card, Mono, PageHeader, fmtDate, inputCls } from "@/components/ecu/ui";
import { downloadBytes } from "@/services/ecuProcessingEngine";
import type { AuditAction, AuditEntry } from "@/services/ecuTypes";

export const Route = createFileRoute("/audit")({
  head: () => ({
    meta: [
      { title: "سجل التدقيق — ECU Master Lab" },
      {
        name: "description",
        content: "سجل تدقيق كامل لكل عملية: رفع، تحليل، مقارنة، توافق، رفض، قواعد، معالجة، تنزيل.",
      },
    ],
  }),
  component: AuditPage,
});

const ACTION_LABELS: Record<AuditAction, string> = {
  upload: "رفع ملف",
  analyze: "تحليل",
  compare: "مقارنة",
  compatibility: "فحص توافق",
  reject: "رفض",
  "rule-create": "إنشاء قاعدة",
  "rule-update": "تعديل قاعدة",
  "rule-delete": "حذف قاعدة",
  "process-start": "بدء معالجة",
  "process-reject": "رفض معالجة",
  "process-success": "نجاح معالجة",
  download: "تنزيل",
  "compare-save": "حفظ مقارنة",
  "compare-delete": "حذف مقارنة محفوظة",
  "library-update": "تعديل المكتبة",
};
const ACTION_CLS: Partial<Record<AuditAction, string>> = {
  reject: "bg-destructive/10 text-destructive",
  "process-reject": "bg-destructive/10 text-destructive",
  "process-success": "bg-success/12 text-success",
  "rule-create": "bg-primary/10 text-primary",
};

function AuditPage() {
  const { audit } = useEcu();
  const [q, setQ] = useState("");
  const [act, setAct] = useState<"" | AuditAction>("");
  const list = useMemo(
    () =>
      audit.filter(
        (a) =>
          (!act || a.action === act) &&
          (!q ||
            [a.summary, ...(a.fileNames ?? []), a.outcome].some((x) =>
              x?.toLowerCase().includes(q.toLowerCase()),
            )),
      ),
    [audit, q, act],
  );

  const exportLog = () => {
    const lines = [
      "ECU Master Lab — سجل التدقيق",
      "=".repeat(40),
      ...audit.map(
        (a) =>
          `${fmtDate(a.at)}\t${ACTION_LABELS[a.action]}\t${a.summary}${a.sha256?.length ? "\t[" + a.sha256.map((h) => h.slice(0, 16)).join(", ") + "]" : ""}`,
      ),
    ];
    downloadBytes(new TextEncoder().encode(lines.join("\n")), `audit_${Date.now()}.txt`);
  };

  return (
    <>
      <PageHeader
        title="سجل التدقيق"
        sub={`${audit.length} حدث`}
        actions={
          audit.length ? (
            <Btn variant="outline" onClick={exportLog}>
              <Download className="h-4 w-4" />
              تصدير
            </Btn>
          ) : undefined
        }
      />
      <Card className="mb-4 flex flex-wrap gap-3 p-4">
        <input
          className={inputCls + " max-w-sm"}
          placeholder="بحث…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          dir="rtl"
          className={inputCls + " max-w-[220px]"}
          value={act}
          onChange={(e) => setAct(e.target.value as AuditAction | "")}
        >
          <option value="">كل الأحداث</option>
          {(Object.keys(ACTION_LABELS) as AuditAction[]).map((a) => (
            <option key={a} value={a}>
              {ACTION_LABELS[a]}
            </option>
          ))}
        </select>
      </Card>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              {["الحدث", "التفاصيل", "الملفات / البصمات", "التاريخ"].map((h) => (
                <th key={h} className="px-4 py-3 text-start font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((a: AuditEntry) => (
              <tr key={a.id} className="border-t border-border align-top">
                <td className="px-4 py-3">
                  <span
                    className={
                      "inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold " +
                      (ACTION_CLS[a.action] ?? "bg-muted text-muted-foreground")
                    }
                  >
                    {ACTION_LABELS[a.action]}
                  </span>
                </td>
                <td className="px-4 py-3">
                  {a.summary}
                  {a.outcome && (
                    <span className="ms-2 text-xs text-muted-foreground">({a.outcome})</span>
                  )}
                </td>
                <td className="px-4 py-3 text-xs text-muted-foreground">
                  {a.fileNames?.length ? (
                    <div>
                      <Mono>{a.fileNames.join(", ")}</Mono>
                    </div>
                  ) : null}
                  {a.sha256?.length ? (
                    <div>
                      <Mono>{a.sha256.map((h) => h.slice(0, 16)).join(" · ")}</Mono>
                    </div>
                  ) : null}
                </td>
                <td className="px-4 py-3 text-muted-foreground">
                  <Mono>{fmtDate(a.at)}</Mono>
                </td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr>
                <td colSpan={4} className="p-10 text-center text-muted-foreground">
                  لا توجد أحداث
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </>
  );
}
