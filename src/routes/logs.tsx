import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { useEcu, storage } from "@/lib/ecu/store";
import { Btn, Card, Mono, PageHeader, ResultBadge, fmtDate, inputCls } from "@/components/ecu/ui";
import { ChecksList } from "@/components/ecu/ChecksList";
import { downloadBytes, formatSize } from "@/services/ecuProcessingEngine";
import type { LogResult } from "@/services/ecuTypes";

export const Route = createFileRoute("/logs")({
  validateSearch: (s: Record<string, unknown>): { q?: string | undefined } => ({
    q: typeof s["q"] === "string" ? (s["q"] as string) : undefined,
  }),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { title: "سجل العمليات — ECU Master Lab" },
      { name: "description", content: "سجل تدقيق كامل لعمليات فحص ومعالجة ملفات BIN." },
      { property: "og:title", content: "سجل العمليات — ECU Master Lab" },
      { property: "og:description", content: "سجل تدقيق عمليات معالجة ملفات ECU." },
    ],
  }),
  component: LogsPage,
});

function LogsPage() {
  const { logs } = useEcu();
  const { q: q0 } = Route.useSearch();
  const [q, setQ] = useState(q0 ?? "");
  const [r, setR] = useState<"" | LogResult>("");
  const list = useMemo(
    () =>
      logs.filter(
        (l) =>
          (!r || l.result === r) &&
          (!q ||
            [l.fileName, l.softwareNumber, l.ecuCode].some((x) =>
              x?.toLowerCase().includes(q.toLowerCase()),
            )),
      ),
    [logs, q, r],
  );
  return (
    <>
      <PageHeader title="سجل العمليات" sub={`${logs.length} عملية`} />
      <Card className="mb-4 flex flex-wrap gap-3 p-4">
        <input
          className={inputCls + " max-w-sm"}
          placeholder="بحث بالملف أو Software أو ECU…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          className={inputCls + " max-w-[220px]"}
          value={r}
          onChange={(e) => setR(e.target.value as LogResult | "")}
        >
          <option value="">كل النتائج</option>
          <option value="inspected">فحص المرجع فقط</option>
          <option value="success">تم التعديل بنجاح</option>
          <option value="not_found">غير موجود بالمكتبة</option>
          <option value="incompatible">غير متوافق - مرفوض</option>
          <option value="unrecognized">تعذر التعرف على الملف</option>
        </select>
      </Card>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              {[
                "الملف المرفوع",
                "الحجم",
                "Software",
                "ECU",
                "النتيجة",
                "التاريخ والوقت",
                "الملف الناتج",
              ].map((h) => (
                <th key={h} className="px-4 py-3 text-start font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((l) => {
              const blob =
                l.result === "success" && l.outputBlobKey
                  ? storage.getBlob(l.outputBlobKey)
                  : undefined;
              return (
                <tr key={l.id} className="border-t border-border align-top">
                  <td className="px-4 py-3">
                    <Mono className="font-semibold">{l.fileName}</Mono>
                    {l.sample && (
                      <span className="ms-2 rounded-md bg-warning/20 px-2 py-0.5 text-[11px] font-semibold text-warning-foreground">
                        عينة — ليست عملية حقيقية
                      </span>
                    )}
                    <div className="mt-0.5 max-w-xs text-xs text-muted-foreground">{l.reason}</div>
                    {l.audit && (
                      <details className="mt-2 max-w-xs text-xs">
                        <summary className="cursor-pointer text-primary">تفاصيل التحقق</summary>
                        <div className="space-y-1 py-2">
                          <div>المرحلة: {l.audit.stage === "inspection" ? "فحص" : "معالجة"}</div>
                          <div>
                            بصمة المدخل: <Mono>{l.audit.inputSha256}</Mono>
                          </div>
                          <div>
                            بصمة المرجع: <Mono>{l.audit.referenceSha256 ?? "—"}</Mono>
                          </div>
                          <div>
                            بصمة المعدّل: <Mono>{l.audit.modifiedSha256 ?? "—"}</Mono>
                          </div>
                          <div>
                            بصمة الناتج: <Mono>{l.audit.outputSha256 ?? "لم يُنتج ملف"}</Mono>
                          </div>
                          <div>
                            حجم الناتج: <Mono>{l.audit.outputSizeBytes ?? "—"}</Mono>
                          </div>
                          <div>
                            البايتات المتغيرة: <Mono>{l.audit.bytesChanged ?? "—"}</Mono>
                          </div>
                          <div>
                            الإزاحات:{" "}
                            <Mono>
                              {l.audit.regionOffsets
                                ?.map((o) => "0x" + o.toString(16).toUpperCase())
                                .join(", ") || "—"}
                            </Mono>
                          </div>
                          <div>
                            Checksum:{" "}
                            {l.audit.checksumStatus === "verified"
                              ? "متحقق بقواعد ملف المعالجة"
                              : "غير متحقق"}
                          </div>
                          {l.audit.mode && (
                            <div>
                              النوع:{" "}
                              {l.audit.mode === "copy" ? "ملف مطابق للأصلي" : "نقل إلى ملف مشابه"}
                            </div>
                          )}
                          {l.audit.checks && <ChecksList checks={l.audit.checks} />}
                        </div>
                      </details>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Mono>{formatSize(l.sizeBytes)}</Mono>
                  </td>
                  <td className="px-4 py-3">
                    <Mono>{l.softwareNumber ?? "—"}</Mono>
                  </td>
                  <td className="px-4 py-3">
                    <Mono>{l.ecuCode ?? "—"}</Mono>
                  </td>
                  <td className="px-4 py-3">
                    <ResultBadge r={l.result} />
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    <Mono>{fmtDate(l.createdAt)}</Mono>
                  </td>
                  <td className="px-4 py-3">
                    <Btn
                      variant="outline"
                      className="whitespace-nowrap px-2 py-1 text-xs"
                      disabled={!blob || !l.outputFileName}
                      title={
                        !blob && l.result === "success"
                          ? "الملف غير متوفر في هذه الجلسة"
                          : undefined
                      }
                      onClick={() => {
                        if (blob && l.outputFileName) downloadBytes(blob, l.outputFileName);
                      }}
                    >
                      <Download className="h-3.5 w-3.5" />
                      تنزيل الملف الناتج
                    </Btn>
                  </td>
                </tr>
              );
            })}
            {list.length === 0 && (
              <tr>
                <td colSpan={7} className="p-10 text-center text-muted-foreground">
                  لا توجد عمليات
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </>
  );
}
