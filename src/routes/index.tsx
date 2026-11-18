import { createFileRoute, Link } from "@tanstack/react-router";
import { CheckCircle2, Cpu, Download, FileStack, Hash, Plus, ScrollText } from "lucide-react";
import { useState } from "react";
import { useEcu, storage } from "@/lib/ecu/store";
import { Card, Mono, PageHeader, ResultBadge, fmtDate, Btn } from "@/components/ecu/ui";
import { EcuForm, SoftwareForm } from "@/components/ecu/forms";
import { downloadBytes } from "@/services/ecuProcessingEngine";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { title: "لوحة التحكم — ECU Master Lab" },
      {
        name: "description",
        content: "نظرة عامة على أنواع ECU ومكتبة السوفت وير وعمليات معالجة ملفات BIN.",
      },
      { property: "og:title", content: "لوحة التحكم — ECU Master Lab" },
      { property: "og:description", content: "نظرة عامة على مكتبة ECU وعمليات المعالجة." },
    ],
  }),
  component: Dashboard,
});

function Dashboard() {
  const { ecuTypes, software, logs } = useEcu();
  const [swOpen, setSwOpen] = useState(false);
  const [ecuOpen, setEcuOpen] = useState(false);
  const files = software.reduce(
    (n, s) => n + (s.original?.hasData ? 1 : 0) + (s.modified?.hasData ? 1 : 0),
    0,
  );
  const ok = logs.filter(
    (l) =>
      !l.sample &&
      l.result === "success" &&
      l.audit?.checksumStatus === "verified" &&
      l.audit.outputSha256 &&
      (l.audit.bytesChanged ?? 0) > 0,
  ).length;
  const kpis = [
    { label: "أنواع وحدات التحكم ECU", v: ecuTypes.length, icon: Cpu },
    { label: "أرقام Software المسجلة", v: software.length, icon: Hash },
    { label: "الملفات الأصلية والمعدّلة", v: files, icon: FileStack },
    { label: "عمليات المعالجة الناجحة", v: ok, icon: CheckCircle2 },
  ];
  const max = Math.max(
    1,
    ...ecuTypes.map((e) => software.filter((s) => s.ecuTypeId === e.id).length),
  );
  return (
    <>
      <PageHeader title="لوحة التحكم" sub="ملخص المكتبة وآخر العمليات" />
      <div className="mb-6 flex flex-wrap gap-2">
        <Link to="/processor">
          <Btn>
            <Plus className="h-4 w-4" />
            معالجة ملف BIN جديد
          </Btn>
        </Link>
        <Btn variant="navy" onClick={() => setSwOpen(true)}>
          <Plus className="h-4 w-4" />
          إضافة رقم Software
        </Btn>
        <Btn variant="navy" onClick={() => setEcuOpen(true)}>
          <Plus className="h-4 w-4" />
          إضافة نوع ECU
        </Btn>
        <Link to="/logs">
          <Btn variant="outline">
            <ScrollText className="h-4 w-4" />
            عرض سجل العمليات
          </Btn>
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.label} className="flex items-center gap-4 p-5">
            <div className="grid h-12 w-12 place-items-center rounded-xl bg-accent text-primary">
              <k.icon className="h-6 w-6" />
            </div>
            <div>
              <div className="font-mono text-3xl font-bold" dir="ltr">
                {k.v}
              </div>
              <div className="text-sm text-muted-foreground">{k.label}</div>
            </div>
          </Card>
        ))}
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="overflow-hidden xl:col-span-2">
          <div className="border-b border-border px-5 py-4 font-bold">
            آخر عمليات معالجة الملفات
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  {["الملف", "Software", "ECU", "الحالة", "الوقت", ""].map((h, i) => (
                    <th key={i} className="px-4 py-2.5 text-start font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {logs.slice(0, 6).map((l) => {
                  const blob = l.outputBlobKey ? storage.getBlob(l.outputBlobKey) : undefined;
                  return (
                    <tr key={l.id} className="border-t border-border">
                      <td className="px-4 py-3">
                        <Mono>{l.fileName}</Mono>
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
                        {l.result === "success" && (
                          <Btn
                            variant="outline"
                            className="px-2 py-1"
                            disabled={!blob}
                            title={blob ? "تنزيل" : "الملف غير متوفر في هذه الجلسة"}
                            onClick={() => {
                              if (blob && l.outputFileName) downloadBytes(blob, l.outputFileName);
                            }}
                          >
                            <Download className="h-4 w-4" />
                          </Btn>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
        <Card className="p-5">
          <div className="mb-4 font-bold">توزيع السوفت وير حسب نوع ECU</div>
          <div className="space-y-4">
            {ecuTypes.map((e) => {
              const n = software.filter((s) => s.ecuTypeId === e.id).length;
              return (
                <div key={e.id}>
                  <div className="mb-1 flex justify-between text-sm">
                    <Mono className="font-semibold">{e.code}</Mono>
                    <Mono className="text-muted-foreground">{n}</Mono>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${(n / max) * 100}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
      {swOpen && <SoftwareForm open onClose={() => setSwOpen(false)} />}
      {ecuOpen && <EcuForm open onClose={() => setEcuOpen(false)} />}
    </>
  );
}
