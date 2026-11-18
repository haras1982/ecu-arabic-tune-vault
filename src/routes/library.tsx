import { createFileRoute } from "@tanstack/react-router";
import { Download, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useEcu, storage } from "@/lib/ecu/store";
import { Btn, Card, Mono, PageHeader, fmtDate, inputCls } from "@/components/ecu/ui";
import { ConfirmModal, SoftwareForm } from "@/components/ecu/forms";
import { downloadBytes, formatSize } from "@/services/ecuProcessingEngine";
import type { SoftwareRecord } from "@/services/ecuTypes";

export const Route = createFileRoute("/library")({
  validateSearch: (s: Record<string, unknown>): { q?: string | undefined } => ({ q: typeof s["q"] === "string" ? (s["q"] as string) : undefined }),
  head: () => ({ meta: [
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { title: "مكتبة السوفت وير — ECU Master Lab" },
    { name: "description", content: "إدارة أرقام Software والملفات الأصلية المحمية والملفات المعدّلة." },
    { property: "og:title", content: "مكتبة السوفت وير — ECU Master Lab" },
    { property: "og:description", content: "أرقام Software وملفات BIN الأصلية والمعدّلة." },
  ] }),
  component: LibraryPage,
});

function LibraryPage() {
  const { software, ecuTypes, deleteSoftware } = useEcu();
  const { q: q0 } = Route.useSearch();
  const [q, setQ] = useState(q0 ?? "");
  const [ecuF, setEcuF] = useState("");
  const [form, setForm] = useState<{ rec?: SoftwareRecord } | null>(null);
  const [del, setDel] = useState<SoftwareRecord | null>(null);
  const list = useMemo(() => software.filter((s) => (!ecuF || s.ecuTypeId === ecuF) && (!q || [s.softwareNumber, s.notes, s.original?.fileName, s.modified?.fileName, s.modified?.tag].some((x) => x?.toLowerCase().includes(q.toLowerCase())))), [software, q, ecuF]);
  const dl = (s: SoftwareRecord, kind: "original" | "modified") => { const b = storage.getBlob(`${s.id}:${kind}`); const meta = s[kind]; if (b && meta) downloadBytes(b, meta.fileName); };
  return (
    <>
      <PageHeader title="إدارة مكتبة السوفت وير" sub={`${software.length} سجل`} actions={<Btn onClick={() => setForm({})}><Plus className="h-4 w-4" />إضافة رقم Software</Btn>} />
      <Card className="mb-4 flex flex-wrap gap-3 p-4">
        <input className={inputCls + " max-w-sm"} placeholder="بحث برقم Software أو اسم الملف…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select dir="ltr" className={inputCls + " max-w-[220px] font-mono"} value={ecuF} onChange={(e) => setEcuF(e.target.value)}>
          <option value="">All ECU types</option>{ecuTypes.map((e) => <option key={e.id} value={e.id}>{e.code}</option>)}
        </select>
      </Card>
      <div className="space-y-3">
        {list.map((s) => {
          const ecu = ecuTypes.find((e) => e.id === s.ecuTypeId);
          return (
            <Card key={s.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2"><Mono className="text-lg font-bold">{s.softwareNumber}</Mono><span className="rounded-md bg-navy px-2 py-0.5 text-xs text-navy-foreground"><Mono>{ecu?.code ?? "?"}</Mono></span>{s.sample && <span className="rounded-md bg-warning/20 px-2 py-0.5 text-xs font-semibold text-warning-foreground" title="بصمات توضيحية بلا ملف حقيقي">عينة — ليست بيانات حقيقية</span>}</div>
                  {s.notes && <p className="mt-1 text-sm text-muted-foreground">{s.notes}</p>}
                  <p className="mt-1 text-xs text-muted-foreground">أضيف: <Mono>{fmtDate(s.createdAt)}</Mono></p>
                </div>
                <div className="flex gap-1">
                  <Btn variant="ghost" className="px-2 py-1" onClick={() => setForm({ rec: s })} aria-label="تعديل"><Pencil className="h-4 w-4" /></Btn>
                  <Btn variant="ghost" className="px-2 py-1 text-destructive" onClick={() => setDel(s)} aria-label="حذف"><Trash2 className="h-4 w-4" /></Btn>
                </div>
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {(["original", "modified"] as const).map((k) => {
                  const m = s[k];
                  return (
                    <div key={k} className="rounded-lg border border-border bg-muted/50 p-3 text-xs">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="font-semibold">{k === "original" ? "الملف الأصلي" : "الملف المعدّل"}</span>
                        {k === "original" && m ? <span className="inline-flex items-center gap-1 text-navy"><Lock className="h-3 w-3" />محمي - للقراءة فقط</span> : s.modified && <span className="rounded-full bg-primary/20 px-2 font-semibold">{s.modified.tag}</span>}
                      </div>
                      {m ? (<>
                        <Mono className="block font-semibold">{m.fileName}</Mono>
                        <Mono className="block text-muted-foreground">{m.sizeBytes.toLocaleString("en")} bytes · {formatSize(m.sizeBytes)}</Mono>
                        <Mono className="block truncate text-muted-foreground">SHA-256: {m.sha256}</Mono>
                        <div className="mt-2 flex items-center gap-2">
                          <Btn variant="outline" className="px-2 py-1 text-xs" disabled={!m.hasData} onClick={() => dl(s, k)}><Download className="h-3.5 w-3.5" />تنزيل</Btn>
                          {!m.hasData && <span className="text-muted-foreground">{s.sample ? "لا يوجد ملف حقيقي لهذا السجل التوضيحي" : "الملف غير موجود في التخزين المحلي لهذا المتصفح — أعد رفعه"}</span>}
                        </div>
                      </>) : <span className="text-muted-foreground">لا يوجد ملف</span>}
                    </div>
                  );
                })}
              </div>
              {s.comparison && <details className="mt-3 border-t border-border pt-3 text-xs">
                <summary className="cursor-pointer font-semibold text-primary">نتائج المقارنة{s.comparison.version === 1 ? " (صيغة قديمة: منطقة لكل بايت)" : ""} — <Mono>{s.comparison.regions.length}</Mono> منطقة · <Mono>{s.comparison.bytesChanged}</Mono> بايت متغير</summary>
                <p className="my-2 text-warning-foreground">فروقات ثنائية فقط؛ لم تُعتمد سلامة الخرائط أو Checksum.</p>
                <div className="max-h-64 overflow-auto"><table className="w-full text-start"><thead><tr>{["الإزاحة", "الطول", "الأصلي HEX", "المعدّل HEX"].map((label) => <th key={label} className="p-2 text-start">{label}</th>)}</tr></thead>
                <tbody>{s.comparison.regions.map((region) => <tr key={region.offset} className="border-t border-border"><td className="p-2"><Mono>{"0x" + region.offset.toString(16).toUpperCase()}</Mono></td><td className="p-2"><Mono>{region.length}</Mono></td><td className="max-w-48 p-2"><Mono>{region.originalHex}</Mono></td><td className="max-w-48 p-2"><Mono>{region.modifiedHex}</Mono></td></tr>)}</tbody></table></div>
              </details>}
            </Card>
          );
        })}
        {list.length === 0 && <Card className="p-10 text-center text-muted-foreground">لا توجد نتائج</Card>}
      </div>
      {form && <SoftwareForm open record={form.rec} onClose={() => setForm(null)} />}
      <ConfirmModal open={!!del} onClose={() => setDel(null)} onConfirm={() => del && deleteSoftware(del.id)} text={`حذف سجل Software ${del?.softwareNumber ?? ""} وملفاته؟`} />
    </>
  );
}
