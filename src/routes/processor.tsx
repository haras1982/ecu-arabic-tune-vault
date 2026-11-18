import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Download, FlaskConical, Loader2, ShieldCheck, UploadCloud, XCircle } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useEcu, storage } from "@/lib/ecu/store";
import { Btn, Card, Field, Mono, PageHeader, inputCls } from "@/components/ecu/ui";
import { SoftwareForm, type PickedFile } from "@/components/ecu/forms";
import { analyzeBinary, buildTestBinary, downloadBytes, formatSize, compareBinaries, compareToReference, processVerifiedModification, processingReadiness, matchAnalysis, validateBinFile } from "@/services/ecuProcessingEngine";
import type { MatchOutcome, OperationAudit, ReferenceDiff, SoftwareRecord } from "@/services/ecuTypes";

/** Only include reference hashes that actually exist (exactOptionalPropertyTypes-safe). */
function referenceAudit(r: SoftwareRecord | undefined): Pick<OperationAudit, "referenceSha256" | "modifiedSha256"> {
  return { ...(r?.original ? { referenceSha256: r.original.sha256 } : {}), ...(r?.modified ? { modifiedSha256: r.modified.sha256 } : {}) };
}

const hexOff = (o: number) => "0x" + o.toString(16).toUpperCase();

export const Route = createFileRoute("/processor")({
  head: () => ({ meta: [
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { title: "معالجة ملفات BIN — ECU Master Lab" },
    { name: "description", content: "فحص ملفات BIN والتحقق من التوافق متعدد العوامل وتوليد الملف المعدّل." },
    { property: "og:title", content: "معالجة ملفات BIN — ECU Master Lab" },
    { property: "og:description", content: "فحص ثنائي حقيقي وتحقق صارم قبل التعديل." },
  ] }),
  component: ProcessorPage,
});

function ProcessorPage() {
  const { ecuTypes, software, addLog, saveSoftware } = useEcu();
  const selection = useRef(0);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [input, setInput] = useState<PickedFile | null>(null);
  const [out, setOut] = useState<MatchOutcome | null>(null);
  const [done, setDone] = useState<{ name: string; data: Uint8Array; sha: string; regions: number; bytes: number; identical: boolean } | null>(null);
  const [refDiff, setRefDiff] = useState<ReferenceDiff | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [t, setT] = useState({ ecu: ecuTypes[0]?.code ?? "EDC17C57", sw: "1037542891", kb: "4096" });

  const run = async (fileName: string, data: Uint8Array, ticket = ++selection.current) => {
    setBusy(true); setDone(null); setOut(null); setRefDiff(null);
    try {
      const a = await analyzeBinary(fileName, data, ecuTypes);
      if (ticket !== selection.current) return;
      const m = matchAnalysis(a, software, ecuTypes, (r) => storage.hasBlob(`${r.id}:modified`));
      setInput({ data, meta: { fileName, sizeBytes: a.sizeBytes, sha256: a.sha256, uploadedAt: new Date().toISOString(), hasData: true } });
      setOut(m);
      const matchedRecord = m.kind === "B" ? undefined : m.record;
      const refBytes = matchedRecord ? storage.getBlob(`${matchedRecord.id}:original`) : undefined;
      if (refBytes) {
        const diff = await compareToReference(data, refBytes);
        if (ticket !== selection.current) return;
        setRefDiff(diff);
      }
      if (m.kind === "A") {
        const ori = storage.getBlob(`${m.record.id}:original`);
        const mod = storage.getBlob(`${m.record.id}:modified`);
        if (ori && mod) {
          const comparison = await compareBinaries(ori, mod);
          if (ticket !== selection.current) return;
          saveSoftware({ ...m.record, comparison });
        }
      }
      addLog({
        fileName, sizeBytes: a.sizeBytes, softwareNumber: a.detectedSoftwareNumbers[0] ?? a.fileNameSoftwareNumbers[0] ?? null, ecuCode: m.kind === "C" && m.ecu ? m.ecu.code : a.detectedEcuCodes[0] ?? null,
        result: m.kind === "A" ? "inspected" : m.kind === "B" ? "not_found" : m.record ? "incompatible" : "unrecognized", reason: m.kind === "A" ? "اكتمل فحص المرجع؛ " + (processingReadiness(m.record, m.ecu) ?? "بانتظار المعالجة") : m.kind === "B" ? "رقم السوفت وير غير مسجل في المكتبة" : m.reasons.join(" | "), outputFileName: null, outputBlobKey: null,
        audit: { stage: "inspection", inputSha256: a.sha256, checksumStatus: "unverified", ...referenceAudit(m.kind === "B" ? undefined : m.record) },
      });
    } catch (e) { toast.error("تعذر قراءة الملف: " + (e as Error).message); }
    if (ticket === selection.current) setBusy(false);
  };
  const onFile = async (f?: File): Promise<void> => {
    if (!f) return;
    const ticket = ++selection.current;
    setInput(null); setOut(null); setDone(null); setRefDiff(null);
    const v = validateBinFile(f.name, f.size);
    if (!v.ok) { toast.error(v.error); return; }
    let data: Uint8Array;
    try { data = new Uint8Array(await f.arrayBuffer()); }
    catch (e) { toast.error(`فشل قراءة الملف "${f.name}" من الجهاز: ${(e as Error).message || "خطأ غير معروف"}`); return; }
    if (data.length !== f.size) { toast.error(`قراءة ناقصة: تم قراءة ${data.length} من ${f.size} بايت`); return; }
    await run(f.name.trim(), data, ticket);
  };
  const apply = async (): Promise<void> => {
    if (out?.kind !== "A" || !input) return;
    if (busy) return;
    const r = out.record;
    const ticket = selection.current;
    const mod = storage.getBlob(`${r.id}:modified`);
    const ori = storage.getBlob(`${r.id}:original`);
    if (!mod || !r.modified) { toast.error("الملف المعدّل غير متوفر"); return; }
    if (!ori) { toast.error("بيانات الملف الأصلي غير محمّلة في هذه الجلسة — مطلوبة لحساب الفروقات"); return; }
    setBusy(true);
    try {
      const res = await processVerifiedModification(input.data, ori, mod, r, out.ecu);
      if (ticket !== selection.current) return;
      const name = input.meta.fileName.replace(/\.bin$/i, "") + `_${r.modified.tag.replace(/[^A-Za-z0-9]+/g, "_")}.bin`;
      const key = `out:${Date.now()}`;
      storage.putBlob(key, res.data);
      addLog({ fileName: input.meta.fileName, sizeBytes: input.meta.sizeBytes, softwareNumber: r.softwareNumber, ecuCode: out.ecu.code, result: "success", reason: res.identicalToLibraryModified ? `نسخة متحقق منها من ملف المكتبة المعدّل (${r.modified.tag}) — الملف المرفوع مطابق للأصلي المرجعي بالبايت؛ ليست نقلاً لتعديل إلى إصدار آخر` : `تطبيق ${r.modified.tag} — ${res.regions} منطقة / ${res.bytesChanged} بايت`, outputFileName: name, outputBlobKey: key, audit: { stage: "processing", inputSha256: input.meta.sha256, ...referenceAudit(r), outputSha256: res.sha256, outputSizeBytes: res.data.length, bytesChanged: res.bytesChanged, regionOffsets: (await compareBinaries(ori, mod)).regions.map((region) => region.offset), checksumStatus: "verified" } });
      setDone({ name, data: res.data, sha: res.sha256, regions: res.regions, bytes: res.bytesChanged, identical: res.identicalToLibraryModified });
      toast.success(res.identicalToLibraryModified ? "تم توليد نسخة متحقق منها من ملف المكتبة المعدّل" : "تم توليد الملف");
    } catch (e) {
      const reason = (e as Error).message;
      addLog({ fileName: input.meta.fileName, sizeBytes: input.meta.sizeBytes, softwareNumber: r.softwareNumber, ecuCode: out.ecu.code, result: "incompatible", reason, outputFileName: null, outputBlobKey: null, audit: { stage: "processing", inputSha256: input.meta.sha256, ...referenceAudit(r), checksumStatus: "unverified" } });
      toast.error(reason);
    } finally { if (ticket === selection.current) setBusy(false); }
  };

  const a = out?.analysis;
  return (
    <>
      <PageHeader title="معالجة ملفات BIN" sub="فحص ثنائي حقيقي — التوافق يتطلب تطابق رقم Software ونوع ECU وحجم الملف بالبايت" />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <label onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); onFile(e.dataTransfer.files[0]); }}
            className={"flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed bg-card p-10 text-center transition " + (drag ? "border-primary bg-accent" : "border-input hover:border-primary")}>
            {busy ? <Loader2 className="h-10 w-10 animate-spin text-primary" /> : <UploadCloud className="h-10 w-10 text-primary" />}
            <div className="font-bold">اسحب ملف <Mono>.BIN</Mono> هنا أو اضغط للاختيار</div>
            <div className="text-xs text-muted-foreground">يتم الفحص محلياً: الحجم بالبايت، <Mono>SHA-256</Mono>، والبحث عن توقيعات ECU وأرقام Software</div>
            <input type="file" accept=".bin,.BIN,.ori,.mod,application/octet-stream,application/x-binary,*/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onFile(f); }} />
          </label>

          {a && (
            <Card className="p-5">
              <div className="mb-3 font-bold">نتيجة الفحص الثنائي</div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="text-xs text-muted-foreground">اسم الملف</dt><dd><Mono>{a.fileName}</Mono></dd></div>
                <div><dt className="text-xs text-muted-foreground">الحجم</dt><dd><Mono>{a.sizeBytes.toLocaleString("en")} bytes ({formatSize(a.sizeBytes)})</Mono></dd></div>
                <div><dt className="text-xs text-muted-foreground">أرقام Software المكتشفة</dt><dd><Mono>{a.detectedSoftwareNumbers.join(", ") || "—"}</Mono></dd></div>
                <div><dt className="text-xs text-muted-foreground">توقيعات ECU المكتشفة</dt><dd><Mono>{a.detectedEcuCodes.join(", ") || "—"}</Mono></dd></div>
                <div><dt className="text-xs text-muted-foreground">رقم Software من اسم الملف (تلميح فقط)</dt><dd><Mono>{a.fileNameSoftwareNumbers.join(", ") || "—"}</Mono></dd></div>
                <div><dt className="text-xs text-muted-foreground">المعالج MCU</dt><dd><Mono>{a.detectedMcus.join(", ") || "—"}</Mono></dd></div>
                <div><dt className="text-xs text-muted-foreground">MCU من الاسم (تلميح فقط)</dt><dd><Mono>{a.fileNameMcus.join(", ") || "—"}</Mono></dd></div>
                <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">SHA-256</dt><dd className="break-all"><Mono>{a.sha256 || "—"}</Mono></dd></div>
              </dl>
            </Card>
          )}

          {out?.kind === "A" && (
            <Card className="border-success/40 bg-success/5 p-5">
              <div className="flex items-center gap-2 text-lg font-bold text-success"><CheckCircle2 className="h-6 w-6" />الملف يطابق المرجع — سلامة التعديل غير معتمدة</div>
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="text-xs text-muted-foreground">Software</dt><dd><Mono className="font-bold">{out.record.softwareNumber}</Mono></dd></div>
                <div><dt className="text-xs text-muted-foreground">ECU</dt><dd><Mono className="font-bold">{out.ecu.code}</Mono> · <Mono>{out.ecu.manufacturer}</Mono></dd></div>
                <div><dt className="text-xs text-muted-foreground">الحجم المتحقق</dt><dd><Mono>{out.analysis.sizeBytes.toLocaleString("en")} bytes</Mono></dd></div>
                <div><dt className="text-xs text-muted-foreground">التعديل</dt><dd><Mono>{out.record.modified?.tag}</Mono></dd></div>
                <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">SHA-256 الأصلي (المكتبة)</dt><dd className="break-all"><Mono>{out.record.original?.sha256 ?? "—"}</Mono></dd></div>
                <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">SHA-256 المعدّل</dt><dd className="break-all"><Mono>{out.record.modified?.sha256}</Mono></dd></div>
                {out.record.notes && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">ملاحظات المكتبة</dt><dd>{out.record.notes}</dd></div>}
              </dl>
              {processingReadiness(out.record, out.ecu) && <p className="mt-4 text-sm text-destructive">{processingReadiness(out.record, out.ecu)}</p>}
              <div className="mt-5 flex flex-wrap items-center gap-3">
                {!done ? <Btn disabled={busy} onClick={apply}><ShieldCheck className="h-4 w-4" />تطبيق التعديل وتوليد الملف</Btn>
                  : <Btn variant="navy" onClick={() => downloadBytes(done.data, done.name)}><Download className="h-4 w-4" />تنزيل <Mono>{done.name}</Mono></Btn>}
                <span className="text-xs text-muted-foreground">الملف المرفوع والملف الأصلي في المكتبة لا يتم تعديلهما.</span>
              </div>
              {done && (done.identical
                ? <p className="mt-2 break-all text-xs text-success">الناتج مطابق بالبايت لملف المكتبة المعدّل (<Mono>{done.regions}</Mono> منطقة / <Mono>{done.bytes}</Mono> بايت عن الأصلي). ملفك مطابق للأصلي المرجعي، لذلك هذه نسخة متحقق منها وليست نقلاً لتعديل إلى إصدار مختلف · SHA-256: <Mono>{done.sha}</Mono></p>
                : <p className="mt-2 break-all text-xs text-success">تم تطبيق <Mono>{done.regions}</Mono> منطقة تعديل (<Mono>{done.bytes}</Mono> بايت) · SHA-256 الناتج: <Mono>{done.sha}</Mono></p>)}
              {done && <p className="mt-1 text-xs text-warning-foreground">تم التحقق من Checksum عبر محلّل الإصدار؛ لا يغني ذلك عن تحقق مهني قبل الكتابة على السيارة.</p>}
            </Card>
          )}

          {out?.kind === "B" && (
            <Card className="border-warning/50 bg-accent p-5">
              <div className="flex items-center gap-2 text-lg font-bold text-warning-foreground"><AlertTriangle className="h-6 w-6" />السوفت وير غير موجود في المكتبة</div>
              <p className="mt-2 text-sm">رقم Software <Mono className="font-bold">{out.softwareNumber}</Mono> بحجم <Mono>{formatSize(out.analysis.sizeBytes)}</Mono> غير مسجل. لا يمكن تطبيق أي تعديل قبل إضافة سجل موثّق مع ملف معدّل.</p>
              <Btn className="mt-4" onClick={() => setAddOpen(true)}>إضافة هذا السوفت وير إلى المكتبة الآن</Btn>
            </Card>
          )}

          {out?.kind === "C" && (
            <Card className="border-destructive/40 bg-destructive/5 p-5">
              <div className="flex items-center gap-2 text-lg font-bold text-destructive"><XCircle className="h-6 w-6" />ملف غير متوافق أو تعذر التعرف عليه</div>
              <p className="mt-2 text-sm">تم حظر المعالجة للأسباب التالية:</p>
              <ul className="mt-2 list-disc space-y-1 ps-5 text-sm">{out.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
              {out.record && <ReferenceDiffPanel record={out.record} diff={refDiff} />}
              {out.record && <p className="mt-3 text-xs text-muted-foreground">السجل المطابق جزئياً: <Mono>{out.record.softwareNumber}</Mono> — <Link to="/library" search={{ q: out.record.softwareNumber }} className="text-primary underline">عرض في المكتبة</Link></p>}
            </Card>
          )}
        </div>

        <Card className="h-fit p-5">
          <div className="mb-1 flex items-center gap-2 font-bold"><FlaskConical className="h-5 w-5 text-primary" />مولّد ملف اختبار</div>
          <p className="mb-4 text-xs text-muted-foreground">ينشئ ملف BIN بترويسة ASCII تحتوي نوع ECU ورقم Software لاختبار المحرك. تنزيله يتيح رفعه كملف أصلي/معدّل في المكتبة.</p>
          <div className="space-y-3">
            <Field label="نوع ECU"><select dir="ltr" className={inputCls + " font-mono"} value={t.ecu} onChange={(e) => setT({ ...t, ecu: e.target.value })}>{ecuTypes.map((e) => <option key={e.id}>{e.code}</option>)}<option value="UNKNOWN">UNKNOWN</option></select></Field>
            <Field label="رقم Software"><input dir="ltr" className={inputCls + " font-mono"} value={t.sw} onChange={(e) => setT({ ...t, sw: e.target.value })} /></Field>
            <Field label="الحجم (KB)"><input dir="ltr" type="number" className={inputCls + " font-mono"} value={t.kb} onChange={(e) => setT({ ...t, kb: e.target.value })} /></Field>
            <div className="flex flex-wrap gap-2">
              <Btn variant="navy" onClick={() => run(`TEST_${t.ecu}_${t.sw}.bin`, buildTestBinary(t.ecu, t.sw, Math.max(1, Math.round(+t.kb * 1024))))}>فحص مباشر</Btn>
              <Btn variant="outline" onClick={() => downloadBytes(buildTestBinary(t.ecu, t.sw, Math.max(1, Math.round(+t.kb * 1024))), `TEST_${t.ecu}_${t.sw}_ORI.bin`)}>تنزيل أصلي</Btn>
              <Btn variant="outline" onClick={() => downloadBytes(buildTestBinary(t.ecu, t.sw, Math.max(1, Math.round(+t.kb * 1024)), 0xaa), `TEST_${t.ecu}_${t.sw}_MOD.bin`)}>تنزيل معدّل</Btn>
            </div>
          </div>
        </Card>
      </div>
      {addOpen && out?.kind === "B" && input && (
        <SoftwareForm open onClose={() => setAddOpen(false)} defaults={{ softwareNumber: out.softwareNumber ?? "", ecuTypeId: ecuTypes.find((e) => e.code === out.ecuCode)?.id, original: input }} />
      )}
    </>
  );
}

/** Real byte comparison against the stored reference original — informational, never an approval. */
function ReferenceDiffPanel({ record, diff }: { record: SoftwareRecord; diff: ReferenceDiff | null }) {
  if (record.sample) return <p className="mt-3 text-xs text-warning-foreground">السجل المطابق سجل عينة توضيحي بلا ملف حقيقي؛ لا يمكن المقارنة به.</p>;
  if (!diff) return <p className="mt-3 text-xs text-muted-foreground">الملف الأصلي المرجعي غير محمّل، لذلك لم تتم المقارنة بالبايت.</p>;
  return (
    <div className="mt-3 rounded-lg border border-border bg-card p-3 text-xs">
      <div className="mb-1 font-semibold">المقارنة مع الأصلي المرجعي ({record.softwareNumber})</div>
      {!diff.sameSize ? (
        <p>الحجم مختلف: <Mono>{diff.inputSizeBytes.toLocaleString("en")}</Mono> مقابل <Mono>{diff.referenceSizeBytes.toLocaleString("en")}</Mono> بايت — لا تُجرى مقارنة بالإزاحة.</p>
      ) : (
        <>
          <p><Mono>{diff.bytesDiffering?.toLocaleString("en")}</Mono> بايت مختلف في <Mono>{diff.regionCount}</Mono> منطقة.</p>
          {diff.firstOffsets.length > 0 && <p className="mt-1 break-all text-muted-foreground">أول الإزاحات: <Mono>{diff.firstOffsets.map(hexOff).join(", ")}</Mono></p>}
          <p className="mt-1 text-muted-foreground">تطابق رقم Software لا يعني تطابق المحتوى؛ أي اختلاف يمنع نقل التعديل.</p>
        </>
      )}
    </div>
  );
}
