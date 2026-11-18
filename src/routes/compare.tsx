import { createFileRoute } from "@tanstack/react-router";
import {
  Download,
  FolderOpen,
  GitCompare,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useEcu, storage } from "@/lib/ecu/store";
import { Btn, Card, Field, Mono, PageHeader, formatPercent, inputCls } from "@/components/ecu/ui";
import { MultiHexDiff } from "@/components/ecu/HexDiff";
import { ConfirmModal } from "@/components/ecu/forms";
import {
  compareMany,
  fromSavedComparison,
  multiComparisonReport,
  toSavedComparison,
  type MultiComparison,
} from "@/services/ecuCompare";
import {
  downloadBytes,
  extractIdentifiers,
  formatSize,
  inspectContent,
  validateBinFile,
} from "@/services/ecuProcessingEngine";
import { profilesFor } from "@/services/ecuTransferEngine";
import type { ExtractedIdentifier, SavedComparison } from "@/services/ecuTypes";

export const Route = createFileRoute("/compare")({
  head: () => ({
    meta: [
      { title: "مقارنة الملفات — ECU Master Lab" },
      {
        name: "description",
        content: "مقارنة ملفين أو أكثر بالبايت مع عرض الهوية والمعرّفات ومناطق الاختلاف.",
      },
    ],
  }),
  component: ComparePage,
});

interface Slot {
  name: string;
  data: Uint8Array;
  ids: ExtractedIdentifier[];
}

const MAX_FILES = 6;
const letter = (i: number) => String.fromCharCode(65 + i);
const fmtId = (i: ExtractedIdentifier) =>
  `${i.kind}:${i.value}${i.offset === null ? "" : "@0x" + i.offset.toString(16).toUpperCase()}`;

function ComparePage() {
  const { software, ecuTypes, profiles, comparisons, addAudit, saveComparison, deleteComparison } =
    useEcu();
  const [slots, setSlots] = useState<(Slot | null)[]>([null, null]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MultiComparison | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  /** Set when the displayed result was reopened from the saved list (no file bytes available). */
  const [openedSaved, setOpenedSaved] = useState<SavedComparison | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SavedComparison | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const setSlot = (i: number, slot: Slot | null) => {
    setSlots((s) => s.map((x, k) => (k === i ? slot : x)));
    setResult(null);
    setSavedId(null);
    setOpenedSaved(null);
  };
  const addSlot = () => setSlots((s) => (s.length < MAX_FILES ? [...s, null] : s));
  const removeSlot = (i: number) => {
    setSlots((s) =>
      s.length > 2 ? s.filter((_, k) => k !== i) : s.map((x, k) => (k === i ? null : x)),
    );
    setResult(null);
    setSavedId(null);
  };

  const pickFile = async (i: number, f?: File) => {
    if (!f) return;
    const v = validateBinFile(f.name, f.size);
    if (!v.ok) {
      toast.error(v.error);
      return;
    }
    const data = new Uint8Array(await f.arrayBuffer());
    const c = inspectContent(data);
    if (!c.ok) {
      toast.error(c.error);
      return;
    }
    setSlot(i, { name: f.name.trim(), data, ids: extractIdentifiers(f.name, data, ecuTypes) });
  };
  const pickLibrary = (i: number, key: string) => {
    if (!key) {
      setSlot(i, null);
      return;
    }
    const [sid, kind, rid] = key.split("|");
    const s = software.find((x) => x.id === sid);
    if (!s) return;
    const blobKey = kind === "ref" ? `${sid}:ref:${rid}` : `${sid}:${kind}`;
    const data = storage.getBlob(blobKey);
    if (!data) {
      toast.error("بيانات الملف غير محمّلة في هذا المتصفح");
      return;
    }
    const meta =
      kind === "original"
        ? s.original
        : kind === "modified"
          ? s.modified
          : s.references?.find((r) => r.id === rid);
    const name = meta?.fileName ?? `${s.softwareNumber}:${kind}`;
    setSlot(i, { name, data, ids: extractIdentifiers(name, data, ecuTypes) });
  };

  const libraryOptions = useMemo(() => {
    const opts: { key: string; label: string }[] = [];
    for (const s of software) {
      if (s.original?.hasData)
        opts.push({
          key: `${s.id}|original|`,
          label: `${s.softwareNumber} · أصلي · ${s.original.fileName}`,
        });
      if (s.modified?.hasData)
        opts.push({
          key: `${s.id}|modified|`,
          label: `${s.softwareNumber} · معدّل · ${s.modified.fileName}`,
        });
      for (const r of s.references ?? [])
        if (r.hasData)
          opts.push({ key: `${s.id}|ref|${r.id}`, label: `${s.softwareNumber} · ${r.fileName}` });
    }
    return opts;
  }, [software]);

  const filled = slots.filter((x): x is Slot => x !== null);

  const run = async () => {
    if (filled.length < 2) {
      toast.error("اختر ملفين على الأقل");
      return;
    }
    setBusy(true);
    try {
      // A profile classifies regions only when ALL files agree on one content software number that
      // maps to exactly one profile; otherwise regions stay "unclassified" rather than guessed.
      const swSets = filled.map(
        (f) =>
          new Set(
            f.ids
              .filter((i) => i.kind === "software" && i.source !== "file-name")
              .map((i) => i.value),
          ),
      );
      const common = [...(swSets[0] ?? [])].filter((v) => swSets.every((s) => s.has(v)));
      const rec =
        common.length === 1 ? software.find((s) => s.softwareNumber === common[0]) : undefined;
      const ecu = rec ? ecuTypes.find((e) => e.id === rec.ecuTypeId) : undefined;
      const matched = rec && ecu ? profilesFor(profiles, rec, ecu) : [];
      const profile = matched.length === 1 ? matched[0] : undefined;
      const c = await compareMany(
        filled.map((f) => ({
          name: f.name,
          data: f.data,
          identifiers: f.ids
            .filter((i) => i.source !== "file-name" && i.confidence !== "low")
            .map(fmtId),
        })),
        profile,
      );
      setResult(c);
      setSavedId(null);
      setOpenedSaved(null);
      addAudit({
        action: "compare",
        summary: `مقارنة ${filled.length} ملفات: ${c.allSameSize ? `${c.unionBytes} بايت مختلف عن A` : "أحجام مختلفة"}`,
        fileNames: filled.map((f) => f.name),
        sha256: c.files.map((f) => f.sha256),
      });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const exportText = () => {
    if (!result) return;
    downloadBytes(
      new TextEncoder().encode(multiComparisonReport(result)),
      `compare_${Date.now()}.txt`,
    );
    addAudit({
      action: "download",
      summary: `تصدير تقرير مقارنة (${result.files.length} ملفات)`,
      fileNames: result.files.map((f) => f.name),
    });
  };
  const exportJson = () => {
    if (!result) return;
    downloadBytes(
      new TextEncoder().encode(JSON.stringify(result, null, 2)),
      `compare_${Date.now()}.json`,
    );
    addAudit({
      action: "download",
      summary: `تصدير نتيجة مقارنة JSON (${result.files.length} ملفات)`,
    });
  };
  const save = () => {
    if (!result) return;
    const id = saveComparison(toSavedComparison(result, "", note.trim()));
    setSavedId(id);
    addAudit({
      action: "compare-save",
      summary: `حفظ نتيجة مقارنة (${result.files.length} ملفات)`,
      fileNames: result.files.map((f) => f.name),
    });
    // The displayed result is kept on screen; it can also be reopened later from the saved list.
    toast.success("حُفظت نتيجة المقارنة — تبقى معروضة ويمكن فتحها لاحقاً من المحفوظات");
  };

  const openSaved = (c: SavedComparison) => {
    setSlots([null, null]);
    setResult(fromSavedComparison(c));
    setSavedId(c.id);
    setOpenedSaved(c);
    setNote(c.note);
    setTimeout(() => resultRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }), 0);
  };

  const newComparison = () => {
    setSlots([null, null]);
    setResult(null);
    setSavedId(null);
    setOpenedSaved(null);
    setNote("");
  };

  const confirmDelete = () => {
    const c = pendingDelete;
    if (!c) return;
    deleteComparison(c.id);
    addAudit({ action: "compare-delete", summary: `حذف مقارنة محفوظة (${c.files.length} ملفات)` });
    if (openedSaved?.id === c.id || savedId === c.id) {
      setResult(null);
      setSavedId(null);
      setOpenedSaved(null);
    }
    toast.success("حُذفت نتيجة المقارنة المحفوظة");
  };

  return (
    <>
      <PageHeader
        title="مقارنة الملفات"
        sub="مقارنة بايتية حقيقية لملفين إلى ستة ملفات — المقارنة ليست حكماً على التوافق"
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {slots.map((slot, i) => (
          <Card key={i} className="p-5" data-testid={`slot-${letter(i)}`}>
            <div className="mb-3 flex items-center justify-between">
              <span className="font-bold">الملف {letter(i)}</span>
              {(slot || slots.length > 2) && (
                <Btn
                  variant="ghost"
                  className="px-2 py-1"
                  aria-label={`إزالة الملف ${letter(i)}`}
                  onClick={() => (slot ? setSlot(i, null) : removeSlot(i))}
                >
                  <X className="h-4 w-4" />
                </Btn>
              )}
            </div>
            {slot ? (
              <div className="space-y-1 text-xs">
                <div>
                  <Mono className="font-semibold">{slot.name}</Mono>
                </div>
                <div className="text-muted-foreground">
                  <Mono>
                    {slot.data.length.toLocaleString("en")} bytes · {formatSize(slot.data.length)}
                  </Mono>
                </div>
                <IdChips ids={slot.ids} />
              </div>
            ) : (
              <div className="space-y-3">
                <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-input p-5 text-center text-sm hover:border-primary">
                  <UploadCloud className="h-6 w-6 text-primary" />
                  رفع ملف
                  <input
                    type="file"
                    accept=".bin,.BIN,.ori,.mod,application/octet-stream,*/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      void pickFile(i, f);
                    }}
                  />
                </label>
                <Field label="أو اختر من المكتبة">
                  <select
                    dir="rtl"
                    className={inputCls}
                    onChange={(e) => pickLibrary(i, e.target.value)}
                    defaultValue=""
                  >
                    <option value="">—</option>
                    {libraryOptions.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
          </Card>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Btn variant="outline" disabled={slots.length >= MAX_FILES} onClick={addSlot}>
          <Plus className="h-4 w-4" />
          إضافة ملف
        </Btn>
        <Btn disabled={filled.length < 2 || busy} onClick={run}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitCompare className="h-4 w-4" />}
          قارن
        </Btn>
        {(result || filled.length > 0) && (
          <Btn variant="outline" onClick={newComparison}>
            <RotateCcw className="h-4 w-4" />
            مقارنة جديدة
          </Btn>
        )}
        {result && (
          <>
            <Btn variant="outline" onClick={exportText}>
              <Download className="h-4 w-4" />
              تصدير التقرير
            </Btn>
            <Btn variant="outline" onClick={exportJson}>
              <Download className="h-4 w-4" />
              تصدير JSON
            </Btn>
          </>
        )}
      </div>

      {result && (
        <div ref={resultRef} className="scroll-mt-4">
          <Card className="mt-5 p-5" data-testid="compare-result">
            {openedSaved && (
              <div
                role="status"
                data-testid="opened-saved-banner"
                className="mb-4 rounded-lg border border-primary/40 bg-primary/5 p-3 text-xs"
              >
                <div className="font-semibold">
                  مقارنة محفوظة بتاريخ {new Date(openedSaved.createdAt).toLocaleString("ar")}
                  {openedSaved.note ? ` — ${openedSaved.note}` : ""}
                </div>
                <div className="mt-1 text-muted-foreground">
                  معروضة من السجل المحفوظ دون إعادة رفع الملفات. الملفات نفسها لا تُخزَّن مع
                  المقارنة؛ تُحفظ أسماؤها وأحجامها وبصماتها والنتائج فقط.
                  {openedSaved.regions.length < openedSaved.regionCount &&
                    ` يعرض السجل أول ${openedSaved.regions.length} منطقة من ${openedSaved.regionCount}.`}
                </div>
              </div>
            )}
            <div className="grid gap-2 text-xs">
              {result.files.map((f, i) => (
                <div key={i} className="rounded-lg border border-border p-2">
                  <span className="font-bold">{letter(i)}</span> · <Mono>{f.name}</Mono> ·{" "}
                  <Mono>{f.sizeBytes.toLocaleString("en")} bytes</Mono>
                  <div className="break-all text-muted-foreground">
                    SHA-256: <Mono>{f.sha256}</Mono>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4 overflow-auto">
              <table className="text-xs" aria-label="مصفوفة الاختلاف">
                <caption className="pb-1 text-start text-muted-foreground">
                  بايتات مختلفة بين كل زوج (— = حجمان مختلفان)
                </caption>
                <thead>
                  <tr>
                    <th className="p-1" />
                    {result.files.map((_, j) => (
                      <th key={j} className="p-1">
                        {letter(j)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.matrix.map((row, i) => (
                    <tr key={i}>
                      <th className="p-1">{letter(i)}</th>
                      {row.map((v, j) => (
                        <td key={j} className="border border-border p-1 text-center">
                          <Mono>{i === j ? "·" : v < 0 ? "—" : v.toLocaleString("en")}</Mono>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!result.allSameSize ? (
              <p className="mt-3 text-sm text-destructive">
                الأحجام مختلفة — لا تُجرى مقارنة بالإزاحة.
              </p>
            ) : (
              <>
                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">بايتات تختلف عن A (اتحاد)</dt>
                    <dd>
                      <Mono className="text-lg font-bold">
                        {result.unionBytes < 0
                          ? "غير محفوظ"
                          : result.unionBytes.toLocaleString("en")}
                      </Mono>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">نسبة الاختلاف</dt>
                    <dd>
                      <Mono className="text-lg font-bold">
                        {result.unionPercent < 0 ? "غير محفوظ" : formatPercent(result.unionPercent)}
                      </Mono>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">عدد المناطق</dt>
                    <dd>
                      <Mono className="text-lg font-bold">{result.regionCount}</Mono>
                    </dd>
                  </div>
                </dl>
                {!result.classified && (
                  <p className="my-3 rounded-lg bg-muted p-2 text-xs text-muted-foreground">
                    المناطق غير مصنّفة إلى هوية/معايرة لعدم وجود ملف قواعد واحد موثّق ينطبق على كل
                    الملفات. لا تُفسَّر وظيفة أي منطقة دون تعريف موثوق.
                  </p>
                )}
                <div className="mt-4">
                  <MultiHexDiff
                    regions={result.regions}
                    regionCount={result.regionCount}
                    fileLetters={result.files.map((_, i) => letter(i))}
                  />
                </div>
              </>
            )}
            {!openedSaved && (
              <div className="mt-5 flex flex-wrap items-end gap-3 border-t border-border pt-4">
                <Field label="ملاحظة للحفظ (اختياري)">
                  <input
                    className={inputCls}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={300}
                  />
                </Field>
                <Btn variant="outline" disabled={savedId !== null} onClick={save}>
                  <Save className="h-4 w-4" />
                  {savedId ? "محفوظة" : "حفظ في المكتبة"}
                </Btn>
              </div>
            )}
          </Card>
        </div>
      )}

      {comparisons.length > 0 && (
        <Card className="mt-5 p-5" data-testid="saved-comparisons">
          <h2 className="mb-3 font-bold">المقارنات المحفوظة ({comparisons.length})</h2>
          <ul className="space-y-2 text-xs">
            {comparisons.map((c) => (
              <li
                key={c.id}
                data-testid="saved-item"
                className={
                  "flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 " +
                  (openedSaved?.id === c.id ? "border-primary bg-primary/5" : "border-border")
                }
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 cursor-pointer text-start hover:underline"
                  onClick={() => openSaved(c)}
                  aria-label={`فتح المقارنة المحفوظة بتاريخ ${new Date(c.createdAt).toLocaleString("ar")}`}
                >
                  <div>
                    {new Date(c.createdAt).toLocaleString("ar")} · {c.files.length} ملفات ·{" "}
                    {c.regionCount < 0 ? "أحجام مختلفة" : `${c.regionCount} منطقة`}
                  </div>
                  <div className="truncate text-muted-foreground">
                    {c.files.map((f) => f.name).join(" ، ")}
                    {c.note ? ` — ${c.note}` : ""}
                  </div>
                </button>
                <div className="flex gap-1">
                  <Btn variant="outline" className="px-2 py-1" onClick={() => openSaved(c)}>
                    <FolderOpen className="h-4 w-4" />
                    فتح
                  </Btn>
                  <Btn
                    variant="ghost"
                    className="px-2 py-1"
                    aria-label="حذف المقارنة المحفوظة"
                    onClick={() => setPendingDelete(c)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Btn>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <ConfirmModal
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
        text="حذف نتيجة المقارنة المحفوظة نهائياً؟ لا يمس ذلك أي ملف في المكتبة."
      />
    </>
  );
}

function IdChips({ ids }: { ids: ExtractedIdentifier[] }) {
  const show = ids.filter((i) => i.confidence !== "low" && i.source !== "file-name").slice(0, 8);
  if (!show.length) return <div className="text-muted-foreground">لا توجد معرّفات عالية الثقة</div>;
  return (
    <div className="flex flex-wrap gap-1 pt-1">
      {show.map((i, k) => (
        <span
          key={k}
          className="rounded-full border border-border bg-muted px-2 py-0.5"
          title={i.note}
        >
          <Mono>{i.value}</Mono>{" "}
          <span className="text-[10px] text-muted-foreground">
            {i.kind}
            {i.offset === null ? "" : ` @0x${i.offset.toString(16).toUpperCase()}`}
          </span>
        </span>
      ))}
    </div>
  );
}
