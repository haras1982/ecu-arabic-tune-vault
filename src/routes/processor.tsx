import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  CheckCircle2,
  Cog,
  Download,
  FlaskConical,
  Loader2,
  ShieldCheck,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useEcu, storage } from "@/lib/ecu/store";
import { Btn, Card, Field, Mono, PageHeader, inputCls } from "@/components/ecu/ui";
import { SoftwareForm, type PickedFile } from "@/components/ecu/forms";
import { ChecksList } from "@/components/ecu/ChecksList";
import { ErrorExplain, toastExplained } from "@/components/ecu/ErrorExplain";
import { RecognitionCard } from "@/components/ecu/RecognitionCard";
import { processingStatus, recognizeFile } from "@/lib/ecu/recognition";
import { KNOWN_ERRORS, explain, explainDecision, explainOutcome } from "@/lib/ecu/errorMessages";
import {
  analyzeBinary,
  buildTestBinary,
  downloadBytes,
  formatSize,
  compareBinaries,
  compareToReference,
  evaluateTransfer,
  matchAnalysis,
  validateBinFile,
  type TransferDecision,
  profilesFor,
} from "@/services/ecuProcessingEngine";
import type {
  MatchOutcome,
  OperationAudit,
  ReferenceDiff,
  SoftwareRecord,
} from "@/services/ecuTypes";

/** Only include reference hashes that actually exist (exactOptionalPropertyTypes-safe). */
function referenceAudit(
  r: SoftwareRecord | undefined,
): Pick<OperationAudit, "referenceSha256" | "modifiedSha256"> {
  return {
    ...(r?.original ? { referenceSha256: r.original.sha256 } : {}),
    ...(r?.modified ? { modifiedSha256: r.modified.sha256 } : {}),
  };
}

const hexOff = (o: number) => "0x" + o.toString(16).toUpperCase();

export const Route = createFileRoute("/processor")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { title: "معالجة ملفات BIN — ECU Master Lab" },
      {
        name: "description",
        content: "فحص ملفات BIN والتحقق من التوافق متعدد العوامل وتوليد الملف المعدّل.",
      },
      { property: "og:title", content: "معالجة ملفات BIN — ECU Master Lab" },
      { property: "og:description", content: "فحص ثنائي حقيقي وقواعد معالجة لكل ECU وSoftware." },
    ],
  }),
  component: ProcessorPage,
});

function ProcessorPage() {
  const { ecuTypes, software, profiles, addLog, addAudit, saveSoftware } = useEcu();
  const selection = useRef(0);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [input, setInput] = useState<PickedFile | null>(null);
  const [out, setOut] = useState<MatchOutcome | null>(null);
  const [decision, setDecision] = useState<TransferDecision | null>(null);
  const [done, setDone] = useState<{ name: string; data: Uint8Array; sha: string } | null>(null);
  const [refDiff, setRefDiff] = useState<ReferenceDiff | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [t, setT] = useState({
    ecu: ecuTypes[0]?.code ?? "EDC17C57",
    sw: "1037542891",
    kb: "4096",
  });

  const reset = () => {
    setOut(null);
    setDone(null);
    setRefDiff(null);
    setDecision(null);
  };

  const run = async (fileName: string, data: Uint8Array, ticket = ++selection.current) => {
    setBusy(true);
    reset();
    try {
      const a = await analyzeBinary(fileName, data, ecuTypes);
      if (ticket !== selection.current) return;
      const m = matchAnalysis(a, software, ecuTypes, (r) => storage.hasBlob(`${r.id}:modified`));
      setInput({
        data,
        meta: {
          fileName,
          sizeBytes: a.sizeBytes,
          sha256: a.sha256,
          uploadedAt: new Date().toISOString(),
          hasData: true,
        },
      });
      setOut(m);
      addAudit({
        action: "analyze",
        summary: `تحليل ${fileName}: ${a.detectedEcuCodes.join("/") || "—"} / ${a.detectedSoftwareNumbers.join(",") || "رقم Software غير موجود"}`,
        fileNames: [fileName],
        sha256: [a.sha256],
      });
      const rec = m.kind === "B" ? undefined : m.record;
      const ori = rec ? storage.getBlob(`${rec.id}:original`) : undefined;
      const mod = rec ? storage.getBlob(`${rec.id}:modified`) : undefined;
      if (ori) {
        const diff = await compareToReference(data, ori);
        if (ticket !== selection.current) return;
        setRefDiff(diff);
      }
      let dec: TransferDecision | null = null;
      if ((m.kind === "A" || m.kind === "S") && ori && mod) {
        const comparison = await compareBinaries(ori, mod);
        dec = await evaluateTransfer(data, ori, mod, m.record, m.ecu, profiles);
        if (ticket !== selection.current) return;
        saveSoftware({ ...m.record, comparison });
        setDecision(dec);
      }
      const failed = dec?.checks.filter((c) => c.status === "fail") ?? [];
      addLog({
        fileName,
        sizeBytes: a.sizeBytes,
        // Content only: the file name never identifies the software.
        softwareNumber: a.detectedSoftwareNumbers[0] ?? null,
        ecuCode:
          m.kind === "B"
            ? (a.detectedEcuCodes[0] ?? null)
            : (m.ecu?.code ?? a.detectedEcuCodes[0] ?? null),
        result:
          m.kind === "B"
            ? "not_found"
            : m.kind === "C"
              ? m.record
                ? "incompatible"
                : "unrecognized"
              : dec?.allowed
                ? "inspected"
                : "incompatible",
        reason:
          m.kind === "B"
            ? KNOWN_ERRORS["sw-not-in-library"].what
            : m.kind === "C"
              ? m.reasons.join(" | ")
              : dec?.allowed
                ? `فحص ناجح (${dec.mode === "copy" ? "مطابق للأصلي" : "ملف مشابه"}) — بانتظار توليد الملف`
                : failed.map((c) => `${c.label}: ${c.detail}`).join(" | ") ||
                  "بيانات المرجع غير محمّلة",
        outputFileName: null,
        outputBlobKey: null,
        audit: {
          stage: "inspection",
          inputSha256: a.sha256,
          checksumStatus: "unverified",
          ...referenceAudit(rec),
          ...(dec ? { checks: dec.checks, mode: dec.mode } : {}),
          ...(dec?.profile ? { profileId: dec.profile.id } : {}),
        },
      });
      if (dec && !dec.allowed)
        addAudit({
          action: "process-reject",
          summary: `رفض معالجة ${fileName}: ${failed.map((c) => c.label).join("، ") || "المرجع غير محمّل"}`,
          fileNames: [fileName],
        });
      else if (m.kind === "C")
        addAudit({
          action: "reject",
          summary: `رفض ${fileName}: ${m.reasons[0] ?? "غير متوافق"}`,
          fileNames: [fileName],
        });
    } catch (e) {
      toastExplained(explain("file-read-failed", (e as Error).message));
    }
    if (ticket === selection.current) setBusy(false);
  };
  const onFile = async (f?: File): Promise<void> => {
    if (!f) return;
    const ticket = ++selection.current;
    setInput(null);
    reset();
    const v = validateBinFile(f.name, f.size);
    if (!v.ok) {
      toastExplained(explain("invalid-file", v.error));
      return;
    }
    let data: Uint8Array;
    try {
      data = new Uint8Array(await f.arrayBuffer());
    } catch (e) {
      toastExplained(
        explain(
          "file-read-failed",
          `فشل قراءة "${f.name}" من الجهاز: ${(e as Error).message || "خطأ غير معروف"}`,
        ),
      );
      return;
    }
    if (data.length !== f.size) {
      toastExplained(
        explain("file-read-failed", `قراءة ناقصة: تمت قراءة ${data.length} من ${f.size} بايت فقط.`),
      );
      return;
    }
    addAudit({
      action: "upload",
      summary: `رفع ${f.name.trim()} (${data.length.toLocaleString("en")} بايت)`,
      fileNames: [f.name.trim()],
    });
    await run(f.name.trim(), data, ticket);
  };
  const generate = (): void => {
    if (
      (out?.kind !== "A" && out?.kind !== "S") ||
      !input ||
      !decision?.allowed ||
      !decision.output ||
      !decision.profile
    )
      return;
    const r = out.record;
    const o = decision.output;
    const tag = (r.modified?.tag ?? "MOD").replace(/[^A-Za-z0-9]+/g, "_");
    const name = input.meta.fileName.replace(/\.bin$/i, "") + `_${tag}.bin`;
    const key = `out:${Date.now()}`;
    storage.putBlob(key, o.data);
    addLog({
      fileName: input.meta.fileName,
      sizeBytes: input.meta.sizeBytes,
      softwareNumber: r.softwareNumber,
      ecuCode: out.ecu.code,
      result: "success",
      reason:
        decision.mode === "copy"
          ? `الملف مطابق للأصلي المرجعي؛ الناتج يساوي المعدّل المرجعي بعد التحقق بقواعد "${decision.profile.name}"`
          : `نُقلت ${o.bytesFromModified} بايت معايرة إلى الملف الجديد وأُعيد حساب ${o.checksumsWritten.length} Checksum بقواعد "${decision.profile.name}"`,
      outputFileName: name,
      outputBlobKey: key,
      audit: {
        stage: "processing",
        inputSha256: input.meta.sha256,
        ...referenceAudit(r),
        outputSha256: o.sha256,
        outputSizeBytes: o.data.length,
        bytesChanged: o.bytesFromModified,
        regionOffsets: o.changedOffsets,
        checksumStatus: "verified",
        profileId: decision.profile.id,
        checks: decision.checks,
        mode: decision.mode,
      },
    });
    addAudit({
      action: "process-success",
      summary: `توليد ${name} بقواعد "${decision.profile.name}" (${decision.mode === "copy" ? "نسخة متحقق منها" : o.bytesFromModified + " بايت منقولة"})`,
      fileNames: [input.meta.fileName, name],
      sha256: [o.sha256],
      outcome: decision.mode,
    });
    setDone({ name, data: o.data, sha: o.sha256 });
    toast.success("تم توليد الملف من ملفك الجديد");
  };

  const a = out?.analysis;
  const unmatchedAnalysis = out?.kind === "B" ? out.analysis : null;
  // ECU + exact size are discovery hints only. They never authorize a binary transfer.
  const similarCandidates = unmatchedAnalysis
    ? software
        .filter((record) => {
          const ecu = ecuTypes.find((item) => item.id === record.ecuTypeId);
          return (
            !!record.original &&
            record.original.sizeBytes === unmatchedAnalysis.sizeBytes &&
            !!ecu &&
            unmatchedAnalysis.detectedEcuCodes.includes(ecu.code)
          );
        })
        .slice(0, 8)
    : [];
  const outcomeError = out ? explainOutcome(out) : null;
  // Recognition is independent of SHA-256, processing profiles and check results.
  const recognition = out ? recognizeFile(out, ecuTypes) : null;
  const status = out ? processingStatus(out, decision) : null;
  const decisionError =
    out && (out.kind === "A" || out.kind === "S")
      ? explainDecision(decision, out.record, profilesFor(profiles, out.record, out.ecu).length)
      : null;
  return (
    <>
      <PageHeader
        title="معالجة ملفات BIN"
        sub="التوافق يتطلب تطابق المحتوى مع المرجع داخل الخرائط المعرّفة وصحة Checksum — لا يكفي رقم Software"
      />
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              void onFile(e.dataTransfer.files[0]);
            }}
            className={
              "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed bg-card p-10 text-center transition " +
              (drag ? "border-primary bg-accent" : "border-input hover:border-primary")
            }
          >
            {busy ? (
              <Loader2 className="h-10 w-10 animate-spin text-primary" />
            ) : (
              <UploadCloud className="h-10 w-10 text-primary" />
            )}
            <div className="font-bold">
              اسحب ملف <Mono>.BIN</Mono> هنا أو اضغط للاختيار
            </div>
            <div className="text-xs text-muted-foreground">
              يتم الفحص محلياً: الحجم بالبايت، <Mono>SHA-256</Mono>، توقيعات ECU وأرقام Software، ثم
              قواعد المعالجة
            </div>
            <input
              type="file"
              accept=".bin,.BIN,.ori,.mod,application/octet-stream,application/x-binary,*/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                void onFile(f);
              }}
            />
          </label>

          {recognition && <RecognitionCard r={recognition} />}

          {a && (
            <Card className="p-5">
              <div className="mb-3 font-bold">نتيجة الفحص الثنائي</div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">اسم الملف</dt>
                  <dd>
                    <Mono>{a.fileName}</Mono>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">الحجم</dt>
                  <dd>
                    <Mono>
                      {a.sizeBytes.toLocaleString("en")} bytes ({formatSize(a.sizeBytes)})
                    </Mono>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">أرقام Software المكتشفة</dt>
                  <dd>
                    <Mono>{a.detectedSoftwareNumbers.join(", ") || "—"}</Mono>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">توقيعات ECU المكتشفة</dt>
                  <dd>
                    <Mono>{a.detectedEcuCodes.join(", ") || "—"}</Mono>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    رقم Software من اسم الملف (تلميح فقط)
                  </dt>
                  <dd>
                    <Mono>{a.fileNameSoftwareNumbers.join(", ") || "—"}</Mono>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">المعالج MCU</dt>
                  <dd>
                    <Mono>{a.detectedMcus.join(", ") || "—"}</Mono>
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">SHA-256</dt>
                  <dd className="break-all">
                    <Mono>{a.sha256 || "—"}</Mono>
                  </dd>
                </div>
              </dl>
            </Card>
          )}

          {(out?.kind === "A" || out?.kind === "S") && (
            <Card
              className={
                "p-5 " + (status?.ready ? "border-success/40 bg-success/5" : "border-border")
              }
              data-testid="processing-card"
            >
              <div
                className={
                  "flex items-center gap-2 text-lg font-bold " +
                  (status?.ready ? "text-success" : "text-foreground")
                }
              >
                {status?.ready ? (
                  <CheckCircle2 className="h-6 w-6" />
                ) : (
                  <Cog className="h-6 w-6 text-muted-foreground" />
                )}
                {status?.title}
              </div>
              {out.kind === "S" && (
                <div
                  className="mt-2 rounded-lg border border-warning/50 bg-accent p-3"
                  data-testid="same-sw-different-file"
                >
                  <ErrorExplain error={KNOWN_ERRORS["same-sw-different-file"]} tone="warning" />
                </div>
              )}
              <p className="mt-1 text-sm">
                {out.kind === "A"
                  ? "الملف مطابق للنسخة المرجعية المحفوظة: رقم Software من المحتوى وبصمة SHA-256 متطابقان."
                  : "رقم Software ونوع ECU والحجم متطابقة لكن المحتوى مختلف عن المرجع — يُقرّر القبول بقواعد المعالجة فقط."}{" "}
                وسم التعديل المرجعي: <Mono>{out.record.modified?.tag ?? "—"}</Mono>
              </p>
              {decisionError && (
                <div className="mt-3 rounded-lg border border-warning/50 bg-accent p-3">
                  <ErrorExplain error={decisionError} tone="warning" />
                  {decision && !decision.profile ? (
                    <Link
                      to="/profiles"
                      className="mt-2 inline-block text-xs text-primary underline"
                    >
                      إضافة قواعد معالجة لهذا ECU/Software
                    </Link>
                  ) : (
                    !decision && (
                      <Link
                        to="/library"
                        search={{ q: out.record.softwareNumber }}
                        className="mt-2 inline-block text-xs text-primary underline"
                      >
                        فتح السجل في المكتبة
                      </Link>
                    )
                  )}
                </div>
              )}
              {decision && <ChecksList checks={decision.checks} />}
              {out.kind === "S" && <ReferenceDiffPanel record={out.record} diff={refDiff} />}
              {decision?.allowed && (
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  {!done ? (
                    <Btn disabled={busy} onClick={generate}>
                      <ShieldCheck className="h-4 w-4" />
                      توليد الملف الناتج
                    </Btn>
                  ) : (
                    <Btn
                      variant="navy"
                      onClick={() => {
                        downloadBytes(done.data, done.name);
                        addAudit({
                          action: "download",
                          summary: `تنزيل ${done.name}`,
                          fileNames: [done.name],
                          sha256: [done.sha],
                        });
                      }}
                    >
                      <Download className="h-4 w-4" />
                      تنزيل <Mono>{done.name}</Mono>
                    </Btn>
                  )}
                  <span className="text-xs text-muted-foreground">
                    يُبنى الناتج من ملفك الجديد؛ ملفك والملفات المرجعية لا تُعدَّل.
                  </span>
                </div>
              )}
              {done && (
                <p className="mt-2 break-all text-xs text-success">
                  SHA-256 الناتج: <Mono>{done.sha}</Mono>
                </p>
              )}
              {decision?.allowed && (
                <p className="mt-2 text-xs text-warning-foreground">
                  النجاح يعني تطابق الملف مع التعريفات المُدخلة وصحة Checksum بالقواعد المثبتة على
                  ملفات المرجع؛ صحة التعريفات نفسها وسلامة المعايرة على السيارة مسؤولية فنية لا
                  يثبتها البرنامج.
                </p>
              )}
            </Card>
          )}

          {out?.kind === "B" && (
            <Card className="border-warning/50 bg-accent p-5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-1 h-6 w-6 shrink-0 text-warning-foreground" />
                <ErrorExplain error={outcomeError!} tone="warning">
                  <p className="text-xs text-muted-foreground">
                    الرقم المكتشف: <Mono className="font-bold">{out.softwareNumber}</Mono> · الحجم:{" "}
                    <Mono>{formatSize(out.analysis.sizeBytes)}</Mono>
                  </p>
                </ErrorExplain>
              </div>
              {similarCandidates.length > 0 && (
                <div className="mt-4 space-y-2" data-testid="similar-reference-candidates">
                  <div className="text-sm font-semibold">
                    سجلات مرجعية مرشحة بنفس ECU والحجم ({similarCandidates.length})
                  </div>
                  <p className="text-xs text-muted-foreground">
                    هذه نتائج بحث أولي فقط. تشابه ECU والحجم لا يثبت تطابق بنية الملف أو توافق المعايرة،
                    لذلك لن تُطبّق فروقاتها تلقائياً.
                  </p>
                  {similarCandidates.map((record) => {
                    const ecu = ecuTypes.find((item) => item.id === record.ecuTypeId);
                    return (
                      <div
                        key={record.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3"
                      >
                        <div className="min-w-0 text-sm">
                          <div className="font-semibold">
                            <Mono>{record.softwareNumber}</Mono>
                            <span className="ms-2 text-xs text-muted-foreground">
                              {ecu?.code ?? "ECU غير معروف"}
                            </span>
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            Original: <Mono>{record.original?.sizeBytes.toLocaleString("en")}</Mono> bytes
                            {" · "}Modified: {record.modified ? record.modified.tag : "غير متوفر"}
                          </div>
                        </div>
                        <Link
                          to="/library"
                          search={{ q: record.softwareNumber }}
                          className="shrink-0 text-xs text-primary underline"
                        >
                          فتح السجل
                        </Link>
                      </div>
                    );
                  })}
                </div>
              )}
              <Btn className="mt-4" onClick={() => setAddOpen(true)}>
                إضافة هذا السوفت وير إلى المكتبة الآن
              </Btn>
            </Card>
          )}

          {out?.kind === "C" && recognition && (
            <Card className="p-5" data-testid="processing-card">
              <div className="flex items-center gap-2 text-lg font-bold">
                <Cog className="h-6 w-6 text-muted-foreground" />
                {status?.title}
              </div>
              <div className="mt-3 rounded-lg border border-warning/50 bg-accent p-3">
                <ErrorExplain error={outcomeError!} tone="warning">
                  <ul className="list-disc space-y-1 ps-5 text-sm" aria-label="تفاصيل السبب">
                    {out.reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </ErrorExplain>
              </div>
              {out.record && <ReferenceDiffPanel record={out.record} diff={refDiff} />}
            </Card>
          )}

          {out?.kind === "C" && !recognition && (
            <Card className="border-destructive/40 bg-destructive/5 p-5">
              <div className="flex items-start gap-2">
                <XCircle className="mt-1 h-6 w-6 shrink-0 text-destructive" />
                <ErrorExplain error={outcomeError!}>
                  <ul className="list-disc space-y-1 ps-5 text-sm" aria-label="تفاصيل السبب">
                    {out.reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </ErrorExplain>
              </div>
              {out.record && <ReferenceDiffPanel record={out.record} diff={refDiff} />}
              {out.record && (
                <p className="mt-3 text-xs text-muted-foreground">
                  السجل المطابق جزئياً: <Mono>{out.record.softwareNumber}</Mono> —{" "}
                  <Link
                    to="/library"
                    search={{ q: out.record.softwareNumber }}
                    className="text-primary underline"
                  >
                    عرض في المكتبة
                  </Link>
                </p>
              )}
            </Card>
          )}
        </div>

        <Card className="h-fit p-5">
          <div className="mb-1 flex items-center gap-2 font-bold">
            <FlaskConical className="h-5 w-5 text-primary" />
            مولّد ملف اصطناعي
          </div>
          <p className="mb-4 text-xs text-muted-foreground">
            ملف اصطناعي لاختبار واجهة المحرك فقط — ليس صورة ECU حقيقية، ونتائجه لا تثبت شيئاً عن
            ملفات السيارات.
          </p>
          <div className="space-y-3">
            <Field label="نوع ECU">
              <select
                dir="ltr"
                className={inputCls + " font-mono"}
                value={t.ecu}
                onChange={(e) => setT({ ...t, ecu: e.target.value })}
              >
                {ecuTypes.map((e) => (
                  <option key={e.id}>{e.code}</option>
                ))}
                <option value="UNKNOWN">UNKNOWN</option>
              </select>
            </Field>
            <Field label="رقم Software">
              <input
                dir="ltr"
                className={inputCls + " font-mono"}
                value={t.sw}
                onChange={(e) => setT({ ...t, sw: e.target.value })}
              />
            </Field>
            <Field label="الحجم (KB)">
              <input
                dir="ltr"
                type="number"
                className={inputCls + " font-mono"}
                value={t.kb}
                onChange={(e) => setT({ ...t, kb: e.target.value })}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Btn
                variant="navy"
                onClick={() =>
                  void run(
                    `TEST_${t.ecu}_${t.sw}.bin`,
                    buildTestBinary(t.ecu, t.sw, Math.max(1, Math.round(+t.kb * 1024))),
                  )
                }
              >
                فحص مباشر
              </Btn>
              <Btn
                variant="outline"
                onClick={() =>
                  downloadBytes(
                    buildTestBinary(t.ecu, t.sw, Math.max(1, Math.round(+t.kb * 1024))),
                    `TEST_${t.ecu}_${t.sw}_ORI.bin`,
                  )
                }
              >
                تنزيل أصلي
              </Btn>
              <Btn
                variant="outline"
                onClick={() =>
                  downloadBytes(
                    buildTestBinary(t.ecu, t.sw, Math.max(1, Math.round(+t.kb * 1024)), 0xaa),
                    `TEST_${t.ecu}_${t.sw}_MOD.bin`,
                  )
                }
              >
                تنزيل معدّل
              </Btn>
            </div>
          </div>
        </Card>
      </div>
      {addOpen && out?.kind === "B" && input && (
        <SoftwareForm
          open
          onClose={() => setAddOpen(false)}
          defaults={{
            softwareNumber: out.softwareNumber ?? "",
            ecuTypeId: ecuTypes.find((e) => e.code === out.ecuCode)?.id,
            original: input,
          }}
        />
      )}
    </>
  );
}

/** Real byte comparison against the stored reference original — informational, never an approval. */
function ReferenceDiffPanel({
  record,
  diff,
}: {
  record: SoftwareRecord;
  diff: ReferenceDiff | null;
}) {
  if (record.sample)
    return (
      <p className="mt-3 text-xs text-warning-foreground">
        السجل المطابق سجل عينة توضيحي بلا ملف حقيقي؛ لا يمكن المقارنة به.
      </p>
    );
  if (!diff)
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        الملف الأصلي المرجعي غير محمّل، لذلك لم تتم المقارنة بالبايت.
      </p>
    );
  return (
    <div className="mt-3 rounded-lg border border-border bg-card p-3 text-xs">
      <div className="mb-1 font-semibold">المقارنة مع الأصلي المرجعي ({record.softwareNumber})</div>
      {!diff.sameSize ? (
        <p>
          الحجم مختلف: <Mono>{diff.inputSizeBytes.toLocaleString("en")}</Mono> مقابل{" "}
          <Mono>{diff.referenceSizeBytes.toLocaleString("en")}</Mono> بايت — لا تُجرى مقارنة
          بالإزاحة.
        </p>
      ) : (
        <>
          <p>
            <Mono>{diff.bytesDiffering?.toLocaleString("en")}</Mono> بايت مختلف في{" "}
            <Mono>{diff.regionCount}</Mono> منطقة.
          </p>
          {diff.firstOffsets.length > 0 && (
            <p className="mt-1 break-all text-muted-foreground">
              أول الإزاحات: <Mono>{diff.firstOffsets.map(hexOff).join(", ")}</Mono>
            </p>
          )}
          <p className="mt-1 text-muted-foreground">
            تطابق رقم Software لا يعني تطابق المحتوى. الاختلاف داخل مناطق الخرائط المعرّفة يمنع
            النقل، وخارجها يبقى كما هو في الناتج — ويقرّر ذلك ملف قواعد المعالجة فقط.
          </p>
        </>
      )}
    </div>
  );
}
