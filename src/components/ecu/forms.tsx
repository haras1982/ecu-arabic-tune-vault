import { toastExplained } from "@/components/ecu/ErrorExplain";
import { explain } from "@/lib/ecu/errorMessages";
import { KNOWN_BRANDS, normalizeBrand } from "@/lib/ecu/libraryGroups";
import { useState } from "react";
import { Lock, Upload } from "lucide-react";
import { toast } from "sonner";
import { useEcu, storage } from "@/lib/ecu/store";
import {
  compareBinaries,
  contentSoftwareNumbers,
  formatSize,
  sha256Hex,
  inspectContent,
  validateBinFile,
} from "@/services/ecuProcessingEngine";
import {
  KNOWN_MANUFACTURERS,
  type BinFileMeta,
  type EcuType,
  type Manufacturer,
  type SoftwareRecord,
} from "@/services/ecuTypes";
import { Btn, Field, Modal, Mono, inputCls } from "./ui";

export interface PickedFile {
  meta: BinFileMeta;
  data: Uint8Array;
}

export async function readBinFile(f: File): Promise<PickedFile> {
  const v = validateBinFile(f.name, f.size);
  if (!v.ok) throw new Error(v.error);
  const data = new Uint8Array(await f.arrayBuffer());
  if (data.length !== f.size) throw new Error(`قراءة ناقصة: ${data.length} من ${f.size} بايت`);
  const content = inspectContent(data);
  if (!content.ok) throw new Error(content.error);
  return {
    data,
    meta: {
      fileName: f.name,
      sizeBytes: data.length,
      sha256: await sha256Hex(data),
      uploadedAt: new Date().toISOString(),
      hasData: true,
    },
  };
}

function FileSlot({
  label,
  meta,
  locked,
  onPick,
}: {
  label: string;
  meta: BinFileMeta | null;
  locked?: boolean;
  onPick(p: PickedFile): void;
}) {
  return (
    <div className="rounded-lg border border-dashed border-input bg-muted/50 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-semibold">{label}</span>
        {locked && (
          <span className="inline-flex items-center gap-1 rounded-full bg-navy px-2 py-0.5 text-[11px] font-semibold text-navy-foreground">
            <Lock className="h-3 w-3" />
            محمي - للقراءة فقط
          </span>
        )}
      </div>
      {meta ? (
        <div className="space-y-0.5 text-xs">
          <div>
            <Mono className="font-semibold">{meta.fileName}</Mono>
          </div>
          <div className="text-muted-foreground">
            <Mono>
              {meta.sizeBytes.toLocaleString("en")} bytes · {formatSize(meta.sizeBytes)}
            </Mono>
          </div>
          <div className="break-all text-muted-foreground">
            <Mono>SHA-256: {meta.sha256}</Mono>
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">لم يتم رفع ملف</p>
      )}
      {!locked && (
        <label className="mt-2 inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-semibold hover:bg-muted">
          <Upload className="h-3.5 w-3.5" />
          {meta ? "استبدال" : "اختيار ملف"} <Mono>.bin</Mono>
          <input
            type="file"
            accept=".bin,.BIN,.ori,.mod,application/octet-stream,application/x-binary,*/*"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                onPick(await readBinFile(f));
              } catch (err) {
                toastExplained(explain("file-read-failed", (err as Error).message));
              }
            }}
          />
        </label>
      )}
    </div>
  );
}

/** Parses a comma list into an optional-property spread ({} when empty). */
function splitIds<K extends "hardwareIds" | "calibrationIds">(key: K, v: string) {
  const list = [
    ...new Set(
      v
        .split(/[,;\n]+/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
  return list.length ? ({ [key]: list } as Record<K, string[]>) : ({} as Record<K, string[]>);
}

const OTHER_BRAND = "__other__";

export function SoftwareForm({
  open,
  onClose,
  record,
  defaults,
}: {
  open: boolean;
  onClose(): void;
  record?: SoftwareRecord | undefined;
  defaults?:
    | {
        softwareNumber?: string | undefined;
        ecuTypeId?: string | undefined;
        original?: PickedFile | undefined;
      }
    | undefined;
}) {
  const { ecuTypes, software, saveSoftware } = useEcu();
  const [num, setNum] = useState(record?.softwareNumber ?? defaults?.softwareNumber ?? "");
  const initialBrand = normalizeBrand(record?.brand);
  const [brandSel, setBrandSel] = useState(
    !initialBrand
      ? ""
      : (KNOWN_BRANDS as readonly string[]).includes(initialBrand)
        ? initialBrand
        : OTHER_BRAND,
  );
  const [brandOther, setBrandOther] = useState(brandSel === OTHER_BRAND ? initialBrand : "");
  const [ecuId, setEcuId] = useState(
    record?.ecuTypeId ?? defaults?.ecuTypeId ?? ecuTypes[0]?.id ?? "",
  );
  const [orig, setOrig] = useState<PickedFile | null>(defaults?.original ?? null);
  const [mod, setMod] = useState<PickedFile | null>(null);
  const [tag, setTag] = useState(record?.modified?.tag ?? "Stage 1");
  const [notes, setNotes] = useState(record?.notes ?? "");
  const [hwIds, setHwIds] = useState((record?.hardwareIds ?? []).join(", "));
  const [calIds, setCalIds] = useState((record?.calibrationIds ?? []).join(", "));
  const [saving, setSaving] = useState(false);
  const lockedOrig = !!record?.original;
  const origMeta = record?.original ?? orig?.meta ?? null;
  const modMeta = mod?.meta ?? record?.modified ?? null;

  const brandValue = normalizeBrand(brandSel === OTHER_BRAND ? brandOther : brandSel);
  const submit = async (): Promise<void> => {
    if (saving) return;
    const n = num.trim();
    if (!n) {
      toastExplained(explain("missing-field", "رقم Software فارغ."));
      return;
    }
    if (brandSel === OTHER_BRAND && !brandValue) {
      toastExplained(explain("missing-field", 'اخترت "أخرى" في الماركة دون كتابة اسمها.'));
      return;
    }
    if (!ecuId) {
      toastExplained(explain("missing-field", "لم يتم اختيار نوع ECU."));
      return;
    }
    if (software.some((s) => s.softwareNumber === n && s.id !== record?.id)) {
      toastExplained(
        explain("duplicate-record", `رقم Software ${n} مسجّل مسبقاً في سجل آخر في المكتبة.`),
      );
      return;
    }
    if (mod && origMeta && mod.meta.sizeBytes !== origMeta.sizeBytes) {
      toastExplained(
        explain(
          "modified-size-mismatch",
          `حجم الملف المعدّل ${mod.meta.sizeBytes.toLocaleString("en")} بايت بينما الأصلي ${origMeta.sizeBytes.toLocaleString("en")} بايت؛ يجب أن يتطابقا تماماً.`,
        ),
      );
      return;
    }
    if (mod && origMeta && mod.meta.sha256 === origMeta.sha256) {
      toastExplained(explain("modified-identical"));
      return;
    }
    setSaving(true);
    try {
      const originalData =
        orig?.data ?? (record ? storage.getBlob(`${record.id}:original`) : undefined);
      const modifiedData =
        mod?.data ?? (record ? storage.getBlob(`${record.id}:modified`) : undefined);
      const comparison =
        originalData && modifiedData
          ? await compareBinaries(originalData, modifiedData)
          : mod
            ? undefined
            : record?.comparison;
      if (
        comparison &&
        (!origMeta ||
          !modMeta ||
          comparison.originalSha256 !== origMeta.sha256 ||
          comparison.modifiedSha256 !== modMeta.sha256)
      )
        throw new Error("بيانات الملفات لا تطابق بصمات السجل");
      saveSoftware(
        {
          id: record?.id,
          softwareNumber: n,
          ecuTypeId: ecuId,
          ...(brandValue ? { brand: brandValue } : {}),
          notes,
          ...splitIds("hardwareIds", hwIds),
          ...splitIds("calibrationIds", calIds),
          original: origMeta ? { ...origMeta, immutable: true } : null,
          modified: modMeta ? { ...modMeta, tag } : null,
          ...(comparison ? { comparison } : {}),
          ...(record?.sample ? { sample: true as const } : {}),
        },
        { original: orig?.data, modified: mod?.data },
      );
      toast.success(record ? "تم تحديث السجل" : "تمت إضافة السوفت وير إلى المكتبة");
      if (orig?.data) {
        const inContent = contentSoftwareNumbers(orig.data);
        const up = n.toUpperCase();
        if (!inContent.length)
          toast.warning("لم يُعثر على رقم Software داخل محتوى الملف الأصلي", {
            description:
              "السبب: الملف لا يحتوي رقماً بصيغة معروفة.\nالإجراء التالي: المطابقة ستعتمد على الرقم الذي أدخلته وبصمة SHA-256 فقط؛ تأكد من صحة الرقم.",
            duration: 8000,
          });
        else if (!inContent.some((c) => up === c || up.startsWith(c)))
          toast.warning("الرقم المُدخل لا يطابق الرقم الموجود داخل الملف الأصلي", {
            description: `السبب: المحتوى يحتوي ${inContent.join(", ")} بينما أدخلت ${n}.\nالإجراء التالي: المطابقة تعتمد على رقم المحتوى؛ صحّح رقم السجل إن كان خاطئاً.`,
            duration: 8000,
          });
      }
      onClose();
    } catch (error) {
      toastExplained({
        what: "تعذّر حفظ السجل.",
        why: (error as Error).message || "خطأ غير معروف.",
        next: "تحقق من الملفات المختارة وأعد المحاولة؛ إن تكرر الخطأ أعد تحميل الصفحة.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={record ? "تعديل سجل Software" : "إضافة رقم Software"}
      wide
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="رقم Software">
          <input
            dir="ltr"
            className={inputCls + " font-mono"}
            value={num}
            onChange={(e) => setNum(e.target.value)}
            placeholder="1037542891"
          />
        </Field>
        <Field
          label="الماركة (اختياري)"
          hint="تُستخدم لتصنيف المكتبة؛ لا فرق بين الأحرف الكبيرة والصغيرة"
        >
          <select
            dir="ltr"
            className={inputCls}
            value={brandSel}
            onChange={(e) => setBrandSel(e.target.value)}
          >
            <option value="">— بدون ماركة —</option>
            {KNOWN_BRANDS.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
            <option value={OTHER_BRAND}>أخرى…</option>
          </select>
          {brandSel === OTHER_BRAND && (
            <input
              dir="ltr"
              className={inputCls + " mt-2"}
              value={brandOther}
              onChange={(e) => setBrandOther(e.target.value)}
              placeholder="اسم الماركة"
              aria-label="اسم الماركة الجديدة"
            />
          )}
        </Field>
        <Field label="نوع ECU">
          <select
            dir="ltr"
            className={inputCls + " font-mono"}
            value={ecuId}
            onChange={(e) => setEcuId(e.target.value)}
          >
            {ecuTypes.map((e) => (
              <option key={e.id} value={e.id}>
                {e.code} — {e.manufacturer}
              </option>
            ))}
          </select>
        </Field>
        <FileSlot
          label="الملف الأصلي (Original)"
          meta={origMeta}
          locked={lockedOrig}
          onPick={setOrig}
        />
        <div className="space-y-2">
          <FileSlot label="الملف المعدّل (Modified)" meta={modMeta} onPick={setMod} />
          <Field label="وسم التعديل">
            <input
              dir="ltr"
              list="tags"
              className={inputCls}
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            />
          </Field>
          <datalist id="tags">
            <option>Calibration review</option>
            <option>Stage 1</option>
            <option>Stage 2</option>
          </datalist>
        </div>
        <Field label="Hardware IDs (يدخلها المستخدم)" hint="مفصولة بفاصلة؛ لا تُستخرج تلقائياً">
          <input
            dir="ltr"
            className={inputCls + " font-mono"}
            value={hwIds}
            onChange={(e) => setHwIds(e.target.value)}
          />
        </Field>
        <Field label="Calibration IDs (يدخلها المستخدم)" hint="مفصولة بفاصلة؛ لا تُستخرج تلقائياً">
          <input
            dir="ltr"
            className={inputCls + " font-mono"}
            value={calIds}
            onChange={(e) => setCalIds(e.target.value)}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="ملاحظات فنية">
            <textarea
              className={inputCls}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </div>
      </div>
      {lockedOrig && (
        <p className="mt-3 text-xs text-muted-foreground">
          الملف الأصلي محمي ولا يمكن استبداله أو تعديله بعد حفظه.
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Btn variant="outline" onClick={onClose}>
          إلغاء
        </Btn>
        <Btn disabled={saving} onClick={() => void submit()}>
          {saving ? "جارٍ المقارنة والحفظ…" : "حفظ"}
        </Btn>
      </div>
    </Modal>
  );
}

export function EcuForm({
  open,
  onClose,
  ecu,
}: {
  open: boolean;
  onClose(): void;
  ecu?: EcuType | undefined;
}) {
  const { saveEcu, ecuTypes } = useEcu();
  const [f, setF] = useState({
    code: ecu?.code ?? "",
    manufacturer: ecu?.manufacturer ?? ("Bosch" as Manufacturer),
    mcu: ecu?.mcu ?? "",
    sizeKb: String((ecu?.expectedSizeBytes ?? 4096 * 1024) / 1024),
    notes: ecu?.notes ?? "",
  });
  const submit = (): void => {
    const code = f.code.trim();
    const kb = Number(f.sizeKb);
    const manufacturer = f.manufacturer.trim();
    if (!code) {
      toast.error("أدخل رمز ECU");
      return;
    }
    if (!manufacturer) {
      toast.error("أدخل الشركة المصنعة");
      return;
    }
    if (!Number.isFinite(kb) || kb <= 0) {
      toast.error("حجم الملف غير صالح");
      return;
    }
    if (ecuTypes.some((e) => e.code.toLowerCase() === code.toLowerCase() && e.id !== ecu?.id)) {
      toast.error("نوع ECU مسجل مسبقاً");
      return;
    }
    saveEcu({
      id: ecu?.id,
      code,
      manufacturer,
      mcu: f.mcu,
      expectedSizeBytes: Math.round(kb * 1024),
      notes: f.notes,
    });
    toast.success("تم الحفظ");
    onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={ecu ? "تعديل نوع ECU" : "إضافة نوع ECU"}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="رمز / اسم ECU">
          <input
            dir="ltr"
            className={inputCls + " font-mono"}
            value={f.code}
            onChange={(e) => setF({ ...f, code: e.target.value })}
            placeholder="EDC17C64"
          />
        </Field>
        <Field label="الشركة المصنعة">
          <input
            dir="ltr"
            list="ecu-manufacturers"
            className={inputCls}
            value={f.manufacturer}
            onChange={(e) => setF({ ...f, manufacturer: e.target.value })}
            placeholder="Bosch"
          />
          <datalist id="ecu-manufacturers">
            {KNOWN_MANUFACTURERS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
        <Field label="المعمارية / MCU">
          <input
            dir="ltr"
            className={inputCls + " font-mono"}
            value={f.mcu}
            onChange={(e) => setF({ ...f, mcu: e.target.value })}
            placeholder="TriCore TC1793"
          />
        </Field>
        <Field label="الحجم القياسي (KB)">
          <input
            dir="ltr"
            type="number"
            className={inputCls + " font-mono"}
            value={f.sizeKb}
            onChange={(e) => setF({ ...f, sizeKb: e.target.value })}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label="ملاحظات فنية">
            <textarea
              rows={3}
              className={inputCls}
              value={f.notes}
              onChange={(e) => setF({ ...f, notes: e.target.value })}
            />
          </Field>
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Btn variant="outline" onClick={onClose}>
          إلغاء
        </Btn>
        <Btn onClick={submit}>حفظ</Btn>
      </div>
    </Modal>
  );
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  text,
}: {
  open: boolean;
  onClose(): void;
  onConfirm(): void;
  text: string;
}) {
  return (
    <Modal open={open} onClose={onClose} title="تأكيد الحذف">
      <p className="text-sm">{text}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Btn variant="outline" onClick={onClose}>
          إلغاء
        </Btn>
        <Btn
          variant="danger"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          حذف
        </Btn>
      </div>
    </Modal>
  );
}
