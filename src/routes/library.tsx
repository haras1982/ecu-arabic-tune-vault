import { Link, createFileRoute } from "@tanstack/react-router";
import { Download, FileStack, Lock, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useEcu, storage } from "@/lib/ecu/store";
import { Btn, Card, Field, Modal, Mono, PageHeader, fmtDate, inputCls } from "@/components/ecu/ui";
import { ConfirmModal, SoftwareForm } from "@/components/ecu/forms";
import {
  downloadBytes,
  formatSize,
  sha256Hex,
  inspectContent,
  validateBinFile,
} from "@/services/ecuProcessingEngine";
import { FILE_STATUS_LABELS, type FileStatus, type SoftwareRecord } from "@/services/ecuTypes";
import { groupLibrary } from "@/lib/ecu/libraryGroups";
import { explain } from "@/lib/ecu/errorMessages";
import { toastExplained } from "@/components/ecu/ErrorExplain";
import { toast } from "sonner";

export const Route = createFileRoute("/library")({
  validateSearch: (s: Record<string, unknown>): { q?: string | undefined } => ({
    q: typeof s["q"] === "string" ? (s["q"] as string) : undefined,
  }),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { title: "مكتبة السوفت وير — ECU Master Lab" },
      {
        name: "description",
        content: "إدارة أرقام Software والملفات الأصلية المحمية والملفات المعدّلة.",
      },
      { property: "og:title", content: "مكتبة السوفت وير — ECU Master Lab" },
      { property: "og:description", content: "أرقام Software وملفات BIN الأصلية والمعدّلة." },
    ],
  }),
  component: LibraryPage,
});

function LibraryPage() {
  const { software, ecuTypes, deleteSoftware, logs } = useEcu();
  const [refsFor, setRefsFor] = useState<SoftwareRecord | null>(null);
  const { q: q0 } = Route.useSearch();
  const [q, setQ] = useState(q0 ?? "");
  const [ecuF, setEcuF] = useState("");
  const [form, setForm] = useState<{ rec?: SoftwareRecord } | null>(null);
  const [del, setDel] = useState<SoftwareRecord | null>(null);
  const list = useMemo(
    () =>
      software.filter(
        (s) =>
          (!ecuF || s.ecuTypeId === ecuF) &&
          (!q ||
            [
              s.softwareNumber,
              s.brand,
              s.notes,
              s.original?.fileName,
              s.modified?.fileName,
              s.modified?.tag,
            ].some((x) => x?.toLowerCase().includes(q.toLowerCase()))),
      ),
    [software, q, ecuF],
  );
  const groups = useMemo(() => groupLibrary(list, ecuTypes), [list, ecuTypes]);
  const dl = (s: SoftwareRecord, kind: "original" | "modified") => {
    const b = storage.getBlob(`${s.id}:${kind}`);
    const meta = s[kind];
    if (b && meta) downloadBytes(b, meta.fileName);
  };
  return (
    <>
      <PageHeader
        title="إدارة مكتبة السوفت وير"
        sub={`${software.length} سجل`}
        actions={
          <Btn onClick={() => setForm({})}>
            <Plus className="h-4 w-4" />
            إضافة رقم Software
          </Btn>
        }
      />
      <Card className="mb-4 flex flex-wrap gap-3 p-4">
        <input
          className={inputCls + " max-w-sm"}
          placeholder="بحث برقم Software أو اسم الملف…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          dir="ltr"
          className={inputCls + " max-w-[220px] font-mono"}
          value={ecuF}
          onChange={(e) => setEcuF(e.target.value)}
        >
          <option value="">All ECU types</option>
          {ecuTypes.map((e) => (
            <option key={e.id} value={e.id}>
              {e.code}
            </option>
          ))}
        </select>
      </Card>
      <div className="space-y-4">
        {groups.map((g) => (
          <details key={g.brand || "__none"} open className="rounded-xl border border-border p-3">
            <summary className="cursor-pointer text-base font-bold" data-testid="brand-group">
              الماركة: {g.brand || "بدون ماركة"}
            </summary>
            {g.manufacturers.map((m) => (
              <details key={m.manufacturer} open className="mt-3 ms-3">
                <summary className="cursor-pointer text-sm font-semibold" data-testid="mfr-group">
                  الشركة المصنعة: <Mono>{m.manufacturer}</Mono>
                </summary>
                {m.ecus.map((e) => (
                  <details key={e.ecuCode} open className="mt-2 ms-3">
                    <summary
                      className="cursor-pointer text-sm font-semibold"
                      data-testid="ecu-group"
                    >
                      رمز التحكم: <Mono>{e.ecuCode}</Mono>
                    </summary>
                    <div className="mt-2 space-y-3">
                      {e.records.map((s) => {
                        const ecu = ecuTypes.find((e) => e.id === s.ecuTypeId);
                        return (
                          <Card key={s.id} className="p-4">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <div className="flex items-center gap-2">
                                  <Mono className="text-lg font-bold">{s.softwareNumber}</Mono>
                                  <span className="rounded-md bg-navy px-2 py-0.5 text-xs text-navy-foreground">
                                    <Mono>{ecu?.code ?? "?"}</Mono>
                                  </span>
                                  {s.brand && (
                                    <span className="rounded-md bg-muted px-2 py-0.5 text-xs">
                                      {s.brand}
                                    </span>
                                  )}
                                  {s.sample && (
                                    <span
                                      className="rounded-md bg-warning/20 px-2 py-0.5 text-xs font-semibold text-warning-foreground"
                                      title="بصمات توضيحية بلا ملف حقيقي"
                                    >
                                      عينة — ليست بيانات حقيقية
                                    </span>
                                  )}
                                </div>
                                {s.notes && (
                                  <p className="mt-1 text-sm text-muted-foreground">{s.notes}</p>
                                )}
                                {(s.hardwareIds?.length || s.calibrationIds?.length) && (
                                  <p
                                    className="mt-1 text-xs text-muted-foreground"
                                    data-testid="user-ids"
                                  >
                                    معرّفات أدخلها المستخدم — HW:{" "}
                                    <Mono>{s.hardwareIds?.join(", ") || "—"}</Mono> · Cal:{" "}
                                    <Mono>{s.calibrationIds?.join(", ") || "—"}</Mono>
                                  </p>
                                )}
                                <p className="mt-1 text-xs text-muted-foreground">
                                  أضيف: <Mono>{fmtDate(s.createdAt)}</Mono> · العمليات المرتبطة:{" "}
                                  <Link
                                    to="/logs"
                                    className="underline"
                                    data-testid="linked-ops"
                                    aria-label={`العمليات المرتبطة بـ ${s.softwareNumber}`}
                                  >
                                    <Mono>
                                      {
                                        logs.filter(
                                          (l) =>
                                            !l.sample &&
                                            l.softwareNumber?.toUpperCase() ===
                                              s.softwareNumber.toUpperCase(),
                                        ).length
                                      }
                                    </Mono>
                                  </Link>
                                </p>
                              </div>
                              <div className="flex gap-1">
                                <Btn
                                  variant="ghost"
                                  className="px-2 py-1"
                                  onClick={() => setForm({ rec: s })}
                                  aria-label="تعديل"
                                >
                                  <Pencil className="h-4 w-4" />
                                </Btn>
                                <Btn
                                  variant="ghost"
                                  className="px-2 py-1 text-destructive"
                                  onClick={() => setDel(s)}
                                  aria-label="حذف"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Btn>
                              </div>
                            </div>
                            <div className="mt-3 grid gap-3 md:grid-cols-2">
                              {(["original", "modified"] as const).map((k) => {
                                const m = s[k];
                                return (
                                  <div
                                    key={k}
                                    className="rounded-lg border border-border bg-muted/50 p-3 text-xs"
                                  >
                                    <div className="mb-1 flex items-center justify-between">
                                      <span className="font-semibold">
                                        {k === "original" ? "الملف الأصلي" : "الملف المعدّل"}
                                      </span>
                                      {k === "original" && m ? (
                                        <span className="inline-flex items-center gap-1 text-navy">
                                          <Lock className="h-3 w-3" />
                                          محمي - للقراءة فقط
                                        </span>
                                      ) : (
                                        s.modified && (
                                          <span className="rounded-full bg-primary/20 px-2 font-semibold">
                                            {s.modified.tag}
                                          </span>
                                        )
                                      )}
                                    </div>
                                    {m ? (
                                      <>
                                        <Mono className="block font-semibold">{m.fileName}</Mono>
                                        <Mono className="block text-muted-foreground">
                                          {m.sizeBytes.toLocaleString("en")} bytes ·{" "}
                                          {formatSize(m.sizeBytes)}
                                        </Mono>
                                        <Mono className="block truncate text-muted-foreground">
                                          SHA-256: {m.sha256}
                                        </Mono>
                                        <div className="mt-2 flex items-center gap-2">
                                          <Btn
                                            variant="outline"
                                            className="px-2 py-1 text-xs"
                                            disabled={!m.hasData}
                                            onClick={() => dl(s, k)}
                                          >
                                            <Download className="h-3.5 w-3.5" />
                                            تنزيل
                                          </Btn>
                                          {!m.hasData && (
                                            <span className="text-muted-foreground">
                                              {s.sample
                                                ? "لا يوجد ملف حقيقي لهذا السجل التوضيحي"
                                                : "الملف غير موجود في التخزين المحلي لهذا المتصفح — أعد رفعه"}
                                            </span>
                                          )}
                                        </div>
                                      </>
                                    ) : (
                                      <span className="text-muted-foreground">لا يوجد ملف</span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                            {s.comparison && (
                              <details className="mt-3 border-t border-border pt-3 text-xs">
                                <summary className="cursor-pointer font-semibold text-primary">
                                  نتائج المقارنة
                                  {s.comparison.version === 1
                                    ? " (صيغة قديمة: منطقة لكل بايت)"
                                    : ""}{" "}
                                  — <Mono>{s.comparison.regions.length}</Mono> منطقة ·{" "}
                                  <Mono>{s.comparison.bytesChanged}</Mono> بايت متغير
                                </summary>
                                <p className="my-2 text-warning-foreground">
                                  فروقات ثنائية فقط؛ لم تُعتمد سلامة الخرائط أو Checksum.
                                </p>
                                <div className="max-h-64 overflow-auto">
                                  <table className="w-full text-start">
                                    <thead>
                                      <tr>
                                        {["الإزاحة", "الطول", "الأصلي HEX", "المعدّل HEX"].map(
                                          (label) => (
                                            <th key={label} className="p-2 text-start">
                                              {label}
                                            </th>
                                          ),
                                        )}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {s.comparison.regions.map((region) => (
                                        <tr key={region.offset} className="border-t border-border">
                                          <td className="p-2">
                                            <Mono>
                                              {"0x" + region.offset.toString(16).toUpperCase()}
                                            </Mono>
                                          </td>
                                          <td className="p-2">
                                            <Mono>{region.length}</Mono>
                                          </td>
                                          <td className="max-w-48 p-2">
                                            <Mono>{region.originalHex}</Mono>
                                          </td>
                                          <td className="max-w-48 p-2">
                                            <Mono>{region.modifiedHex}</Mono>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </details>
                            )}
                            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                              <FileStack className="h-4 w-4 text-muted-foreground" />
                              <span className="text-xs font-semibold">
                                ملفات مرجعية إضافية: <Mono>{s.references?.length ?? 0}</Mono>
                              </span>
                              {(s.references ?? []).map((r) => (
                                <span
                                  key={r.id}
                                  className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px]"
                                  title={r.fileName}
                                >
                                  {FILE_STATUS_LABELS[r.status]}
                                </span>
                              ))}
                              <Btn
                                variant="outline"
                                className="ms-auto px-2 py-1 text-xs"
                                onClick={() => setRefsFor(s)}
                              >
                                <Plus className="h-3.5 w-3.5" />
                                إدارة الملفات المرجعية
                              </Btn>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  </details>
                ))}
              </details>
            ))}
          </details>
        ))}
        {list.length === 0 && (
          <Card className="p-10 text-center text-muted-foreground">لا توجد نتائج</Card>
        )}
      </div>
      {form && <SoftwareForm open record={form.rec} onClose={() => setForm(null)} />}
      {refsFor && <RefFilesModal record={refsFor} onClose={() => setRefsFor(null)} />}
      <ConfirmModal
        open={!!del}
        onClose={() => setDel(null)}
        onConfirm={() => del && deleteSoftware(del.id)}
        text={`حذف سجل Software ${del?.softwareNumber ?? ""} وملفاته؟`}
      />
    </>
  );
}

const STATUSES: FileStatus[] = [
  "reference",
  "similar",
  "unknown",
  "modified_verified",
  "original_verified",
];

/** Attach / manage multiple reference files under one software record. Never merged or auto-compatible. */
function RefFilesModal({ record, onClose }: { record: SoftwareRecord; onClose(): void }) {
  const { software, addReferenceFile, updateReferenceFile, deleteReferenceFile, addAudit } =
    useEcu();
  const live = software.find((s) => s.id === record.id) ?? record;
  const [status, setStatus] = useState<FileStatus>("reference");
  const [source, setSource] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const attach = async (f?: File) => {
    if (!f) return;
    const v = validateBinFile(f.name, f.size);
    if (!v.ok) {
      toastExplained(explain("invalid-file", v.error));
      return;
    }
    setBusy(true);
    try {
      const data = new Uint8Array(await f.arrayBuffer());
      const content = inspectContent(data);
      if (!content.ok) {
        toastExplained(explain("invalid-file", content.error));
        return;
      }
      const sha = await sha256Hex(data);
      addReferenceFile(
        record.id,
        {
          fileName: f.name.trim(),
          sizeBytes: data.length,
          sha256: sha,
          status,
          source: source.trim(),
          notes: notes.trim(),
        },
        data,
      );
      addAudit({
        action: "upload",
        summary: `إرفاق ملف مرجعي "${f.name.trim()}" (${FILE_STATUS_LABELS[status]}) تحت ${record.softwareNumber}`,
        fileNames: [f.name.trim()],
        sha256: [sha],
      });
      toast.success("تم إرفاق الملف المرجعي");
      setSource("");
      setNotes("");
    } catch (e) {
      toastExplained({
        what: "تعذّر إرفاق الملف المرجعي.",
        why: (e as Error).message || "خطأ غير معروف.",
        next: "أعد اختيار الملف وحاول مجدداً؛ إن كانت مساحة تخزين المتصفح ممتلئة فاحذف ملفات غير مستخدمة أولاً.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`الملفات المرجعية — ${record.softwareNumber}`} wide>
      <div className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
        <Field label="الحالة">
          <select
            dir="rtl"
            className={inputCls}
            value={status}
            onChange={(e) => setStatus(e.target.value as FileStatus)}
          >
            {STATUSES.map((st) => (
              <option key={st} value={st}>
                {FILE_STATUS_LABELS[st]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="المصدر">
          <input
            className={inputCls}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="أداة القراءة / جهة العميل…"
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="ملاحظات">
            <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
        <label className="sm:col-span-2 flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-input p-3 text-sm hover:border-primary">
          <Upload className="h-4 w-4" />
          {busy ? "جارٍ الحفظ…" : "رفع ملف مرجعي"}
          <input
            type="file"
            accept=".bin,.BIN,.ori,.mod,application/octet-stream,*/*"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              void attach(f);
            }}
          />
        </label>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        الملفات المرجعية لا تُدمج ولا تُعتبر متوافقة تلقائياً؛ الحالة لا تُستنتج من الاسم بل يحددها
        المستخدم.
      </p>
      <div className="mt-4 space-y-2">
        {(live.references ?? []).length === 0 && (
          <p className="text-sm text-muted-foreground">لا توجد ملفات مرجعية.</p>
        )}
        {(live.references ?? []).map((r) => (
          <div key={r.id} className="rounded-lg border border-border p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Mono className="font-semibold">{r.fileName}</Mono>
              <div className="flex items-center gap-2">
                <select
                  dir="rtl"
                  className={inputCls + " max-w-[150px] py-1 text-xs"}
                  value={r.status}
                  onChange={(e) => {
                    updateReferenceFile(record.id, r.id, { status: e.target.value as FileStatus });
                  }}
                >
                  {STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {FILE_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
                <Btn
                  variant="ghost"
                  className="px-2 py-1"
                  disabled={!r.hasData}
                  onClick={() => {
                    const b = storage.getBlob(`${record.id}:ref:${r.id}`);
                    if (b) downloadBytes(b, r.fileName);
                  }}
                >
                  <Download className="h-3.5 w-3.5" />
                </Btn>
                <Btn
                  variant="ghost"
                  className="px-2 py-1 text-destructive"
                  onClick={() => {
                    deleteReferenceFile(record.id, r.id);
                    addAudit({ action: "reject", summary: `حذف ملف مرجعي "${r.fileName}"` });
                  }}
                >
                  <X className="h-4 w-4" />
                </Btn>
              </div>
            </div>
            <div className="mt-1 text-muted-foreground">
              <Mono className="break-all">
                {formatSize(r.sizeBytes)} · v{r.version ?? 1} · SHA-256: {r.sha256}
              </Mono>
            </div>
            {r.source && <div className="text-muted-foreground">المصدر: {r.source}</div>}
            {!r.hasData && (
              <div className="text-warning-foreground">البيانات غير محمّلة في هذا المتصفح</div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-5 flex justify-end">
        <Btn variant="outline" onClick={onClose}>
          إغلاق
        </Btn>
      </div>
    </Modal>
  );
}
