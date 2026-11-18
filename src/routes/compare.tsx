import { createFileRoute } from "@tanstack/react-router";
import { Download, GitCompare, Loader2, UploadCloud, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useEcu, storage } from "@/lib/ecu/store";
import { Btn, Card, Field, Mono, PageHeader, formatPercent, inputCls } from "@/components/ecu/ui";
import { HexDiff } from "@/components/ecu/HexDiff";
import { comparePair, comparisonReport, type PairComparison } from "@/services/ecuCompare";
import { downloadBytes, extractIdentifiers, formatSize, validateBinFile } from "@/services/ecuProcessingEngine";
import { profilesFor } from "@/services/ecuTransferEngine";
import type { ExtractedIdentifier } from "@/services/ecuTypes";

export const Route = createFileRoute("/compare")({
  head: () => ({ meta: [
    { title: "مقارنة الملفات — ECU Master Lab" },
    { name: "description", content: "مقارنة ملفين أو أكثر بالبايت مع عرض الهوية والمعرّفات ومناطق الاختلاف." },
  ] }),
  component: ComparePage,
});

interface Slot { name: string; data: Uint8Array; sourceId?: string; ids: ExtractedIdentifier[] }

function ComparePage() {
  const { software, ecuTypes, profiles, addAudit } = useEcu();
  const [slots, setSlots] = useState<(Slot | null)[]>([null, null]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PairComparison | null>(null);

  const setSlot = (i: number, slot: Slot | null) => { setSlots((s) => s.map((x, k) => (k === i ? slot : x))); setResult(null); };

  const pickFile = async (i: number, f?: File) => {
    if (!f) return;
    const v = validateBinFile(f.name, f.size);
    if (!v.ok) { toast.error(v.error); return; }
    const data = new Uint8Array(await f.arrayBuffer());
    setSlot(i, { name: f.name.trim(), data, ids: extractIdentifiers(f.name, data, ecuTypes) });
  };
  const pickLibrary = (i: number, key: string) => {
    if (!key) { setSlot(i, null); return; }
    const [sid, kind, rid] = key.split("|");
    const s = software.find((x) => x.id === sid); if (!s) return;
    const blobKey = kind === "ref" ? `${sid}:ref:${rid}` : `${sid}:${kind}`;
    const data = storage.getBlob(blobKey);
    if (!data) { toast.error("بيانات الملف غير محمّلة في هذا المتصفح"); return; }
    const meta = kind === "original" ? s.original : kind === "modified" ? s.modified : s.references?.find((r) => r.id === rid);
    const name = meta?.fileName ?? `${s.softwareNumber}:${kind}`;
    setSlot(i, { name, data, sourceId: blobKey, ids: extractIdentifiers(name, data, ecuTypes) });
  };

  const libraryOptions = useMemo(() => {
    const opts: { key: string; label: string }[] = [];
    for (const s of software) {
      if (s.original?.hasData) opts.push({ key: `${s.id}|original|`, label: `${s.softwareNumber} · أصلي · ${s.original.fileName}` });
      if (s.modified?.hasData) opts.push({ key: `${s.id}|modified|`, label: `${s.softwareNumber} · معدّل · ${s.modified.fileName}` });
      for (const r of s.references ?? []) if (r.hasData) opts.push({ key: `${s.id}|ref|${r.id}`, label: `${s.softwareNumber} · ${r.fileName}` });
    }
    return opts;
  }, [software]);

  const run = async () => {
    const [a, b] = slots;
    if (!a || !b) { toast.error("اختر ملفين"); return; }
    setBusy(true);
    try {
      // Use a profile only if both files agree on ECU+SW and exactly one profile matches.
      const swA = a.ids.find((i) => i.kind === "software" && i.source !== "file-name")?.value;
      const rec = software.find((s) => s.softwareNumber === swA);
      const ecu = rec ? ecuTypes.find((e) => e.id === rec.ecuTypeId) : undefined;
      const matched = rec && ecu ? profilesFor(profiles, rec, ecu) : [];
      const profile = matched.length === 1 ? matched[0] : undefined;
      const c = await comparePair({ name: a.name, data: a.data }, { name: b.name, data: b.data }, profile);
      setResult(c);
      addAudit({ action: "compare", summary: `مقارنة ${a.name} مع ${b.name}: ${c.sameSize ? `${c.bytesDiffering} بايت مختلف` : "حجمان مختلفان"}`, fileNames: [a.name, b.name], sha256: [c.aSha, c.bSha] });
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="مقارنة الملفات" sub="مقارنة بايتية حقيقية — المقارنة ليست حكماً على التوافق" />
      <div className="grid gap-4 lg:grid-cols-2">
        {[0, 1].map((i) => (
          <Card key={i} className="p-5">
            <div className="mb-3 flex items-center justify-between"><span className="font-bold">الملف {i === 0 ? "A" : "B"}</span>{slots[i] && <Btn variant="ghost" className="px-2 py-1" onClick={() => setSlot(i, null)}><X className="h-4 w-4" /></Btn>}</div>
            {slots[i] ? (
              <div className="space-y-1 text-xs">
                <div><Mono className="font-semibold">{slots[i]!.name}</Mono></div>
                <div className="text-muted-foreground"><Mono>{slots[i]!.data.length.toLocaleString("en")} bytes · {formatSize(slots[i]!.data.length)}</Mono></div>
                <IdChips ids={slots[i]!.ids} />
              </div>
            ) : (
              <div className="space-y-3">
                <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-input p-5 text-center text-sm hover:border-primary">
                  <UploadCloud className="h-6 w-6 text-primary" />رفع ملف
                  <input type="file" accept=".bin,.BIN,.ori,.mod,application/octet-stream,*/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void pickFile(i, f); }} />
                </label>
                <Field label="أو اختر من المكتبة"><select dir="rtl" className={inputCls} onChange={(e) => pickLibrary(i, e.target.value)} defaultValue=""><option value="">—</option>{libraryOptions.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></Field>
              </div>
            )}
          </Card>
        ))}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Btn disabled={!slots[0] || !slots[1] || busy} onClick={run}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitCompare className="h-4 w-4" />}قارن</Btn>
        {result && <Btn variant="outline" onClick={() => { downloadBytes(new TextEncoder().encode(comparisonReport(result)), `compare_${Date.now()}.txt`); addAudit({ action: "download", summary: `تصدير تقرير مقارنة ${result.aName} / ${result.bName}` }); }}><Download className="h-4 w-4" />تصدير التقرير</Btn>}
      </div>

      {result && (
        <Card className="mt-5 p-5">
          {!result.sameSize ? (
            <p className="text-sm text-destructive">الحجمان مختلفان ({formatSize(result.sizeA)} مقابل {formatSize(result.sizeB)}) — لا تُجرى مقارنة بالإزاحة.</p>
          ) : (<>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted-foreground">بايتات مختلفة</dt><dd><Mono className="text-lg font-bold">{result.bytesDiffering.toLocaleString("en")}</Mono></dd></div>
              <div><dt className="text-xs text-muted-foreground">نسبة الاختلاف</dt><dd><Mono className="text-lg font-bold">{formatPercent(result.diffPercent)}</Mono></dd></div>
              <div><dt className="text-xs text-muted-foreground">عدد المناطق</dt><dd><Mono className="text-lg font-bold">{result.regionCount}</Mono></dd></div>
              <div className="sm:col-span-3"><dt className="text-xs text-muted-foreground">SHA-256 A</dt><dd className="break-all"><Mono>{result.aSha}</Mono></dd></div>
              <div className="sm:col-span-3"><dt className="text-xs text-muted-foreground">SHA-256 B</dt><dd className="break-all"><Mono>{result.bSha}</Mono></dd></div>
            </dl>
            {!result.classified && <p className="my-3 rounded-lg bg-muted p-2 text-xs text-muted-foreground">المناطق غير مصنّفة إلى هوية/معايرة لعدم وجود ملف قواعد واحد موثّق لهذا الملف.</p>}
            <div className="mt-4"><HexDiff regions={result.regions} regionCount={result.regionCount} /></div>
          </>)}
        </Card>
      )}
    </>
  );
}

function IdChips({ ids }: { ids: ExtractedIdentifier[] }) {
  const show = ids.filter((i) => i.confidence !== "low").slice(0, 6);
  if (!show.length) return <div className="text-muted-foreground">لا توجد معرّفات عالية الثقة</div>;
  return (
    <div className="flex flex-wrap gap-1 pt-1">
      {show.map((i, k) => <span key={k} className="rounded-full border border-border bg-muted px-2 py-0.5" title={i.note}><Mono>{i.value}</Mono> <span className="text-[10px] text-muted-foreground">{i.kind}</span></span>)}
    </div>
  );
}
