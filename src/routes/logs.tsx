import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { useEcu, storage } from "@/lib/ecu/store";
import { Btn, Card, Mono, PageHeader, ResultBadge, fmtDate, inputCls } from "@/components/ecu/ui";
import { downloadBytes, formatSize } from "@/services/ecuProcessingEngine";
import type { LogResult } from "@/services/ecuTypes";

export const Route = createFileRoute("/logs")({
  validateSearch: (s: Record<string, unknown>): { q?: string | undefined } => ({ q: typeof s["q"] === "string" ? (s["q"] as string) : undefined }),
  head: () => ({ meta: [
    { title: "سجل العمليات — ECU Master Lab" },
    { name: "description", content: "سجل تدقيق كامل لعمليات فحص ومعالجة ملفات BIN." },
    { property: "og:title", content: "سجل العمليات" },
    { property: "og:description", content: "سجل تدقيق عمليات معالجة ملفات ECU." },
  ] }),
  component: LogsPage,
});

function LogsPage() {
  const { logs } = useEcu();
  const { q: q0 } = Route.useSearch();
  const [q, setQ] = useState(q0 ?? "");
  const [r, setR] = useState<"" | LogResult>("");
  const list = useMemo(() => logs.filter((l) => (!r || l.result === r) && (!q || [l.fileName, l.softwareNumber, l.ecuCode].some((x) => x?.toLowerCase().includes(q.toLowerCase())))), [logs, q, r]);
  return (
    <>
      <PageHeader title="سجل العمليات" sub={`${logs.length} عملية`} />
      <Card className="mb-4 flex flex-wrap gap-3 p-4">
        <input className={inputCls + " max-w-sm"} placeholder="بحث بالملف أو Software أو ECU…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={inputCls + " max-w-[220px]"} value={r} onChange={(e) => setR(e.target.value as LogResult | "")}>
          <option value="">كل النتائج</option><option value="success">تم التعديل بنجاح</option><option value="not_found">غير موجود بالمكتبة</option><option value="incompatible">غير متوافق - مرفوض</option><option value="unrecognized">تعذر التعرف على الملف</option>
        </select>
      </Card>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted text-xs text-muted-foreground"><tr>{["الملف المرفوع", "الحجم", "Software", "ECU", "النتيجة", "التاريخ والوقت", "الملف الناتج"].map((h) => <th key={h} className="px-4 py-3 text-start font-semibold">{h}</th>)}</tr></thead>
          <tbody>
            {list.map((l) => {
              const blob = l.result === "success" && l.outputBlobKey ? storage.getBlob(l.outputBlobKey) : undefined;
              return (
                <tr key={l.id} className="border-t border-border align-top">
                  <td className="px-4 py-3"><Mono className="font-semibold">{l.fileName}</Mono><div className="mt-0.5 max-w-xs text-xs text-muted-foreground">{l.reason}</div></td>
                  <td className="px-4 py-3"><Mono>{formatSize(l.sizeBytes)}</Mono></td>
                  <td className="px-4 py-3"><Mono>{l.softwareNumber ?? "—"}</Mono></td>
                  <td className="px-4 py-3"><Mono>{l.ecuCode ?? "—"}</Mono></td>
                  <td className="px-4 py-3"><ResultBadge r={l.result} /></td>
                  <td className="px-4 py-3 text-muted-foreground"><Mono>{fmtDate(l.createdAt)}</Mono></td>
                  <td className="px-4 py-3"><Btn variant="outline" className="whitespace-nowrap px-2 py-1 text-xs" disabled={!blob} title={!blob && l.result === "success" ? "الملف غير متوفر في هذه الجلسة" : undefined} onClick={() => blob && downloadBytes(blob, l.outputFileName!)}><Download className="h-3.5 w-3.5" />تنزيل الملف الناتج</Btn></td>
                </tr>
              );
            })}
            {list.length === 0 && <tr><td colSpan={7} className="p-10 text-center text-muted-foreground">لا توجد عمليات</td></tr>}
          </tbody>
        </table>
      </Card>
    </>
  );
}
