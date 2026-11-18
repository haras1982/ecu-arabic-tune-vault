import { createFileRoute } from "@tanstack/react-router";
import { FileJson, FlaskConical, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useEcu, storage } from "@/lib/ecu/store";
import { Btn, Card, Field, Modal, Mono, PageHeader, fmtDate, inputCls } from "@/components/ecu/ui";
import { ConfirmModal } from "@/components/ecu/forms";
import { ChecksList } from "@/components/ecu/ChecksList";
import {
  CHECKSUM_ALGORITHMS,
  downloadBytes,
  testProfileOnReference,
  validateProfileShape,
} from "@/services/ecuProcessingEngine";
import { fmtRanges, parseHex, parseRanges, toHex } from "@/lib/ecu/hex";
import type {
  ChecksumAlgorithm,
  ChecksumComplement,
  ChecksumRule,
  IdentityField,
  NamedRange,
  ProcessingProfile,
  TransferCheck,
} from "@/services/ecuTypes";

export const Route = createFileRoute("/profiles")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { title: "قواعد المعالجة — ECU Master Lab" },
      {
        name: "description",
        content: "تعريف مناطق الخرائط وقواعد Checksum لكل نوع ECU ورقم Software.",
      },
      { property: "og:title", content: "قواعد المعالجة — ECU Master Lab" },
      { property: "og:description", content: "قواعد معالجة مستقلة لكل ECU وSoftware." },
    ],
  }),
  component: ProfilesPage,
});

const uid = (p: string) =>
  `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
type RegionDraft = { id: string; label: string; start: string; end: string };
type RuleDraft = {
  id: string;
  label: string;
  algorithm: ChecksumAlgorithm;
  ranges: string;
  storeOffset: string;
  storeEndian: "be" | "le";
  complement: ChecksumComplement;
};

/** Keeps only well-formed identity fields; each must carry a documented source. */
export function sanitizeIdentityFields(input: unknown[]): IdentityField[] {
  const out: IdentityField[] = [];
  for (const x of input) {
    const f = x as Partial<IdentityField> | null;
    if (
      f &&
      (f.kind === "hardware" || f.kind === "calibration") &&
      typeof f.label === "string" &&
      f.label.trim() &&
      Number.isSafeInteger(f.offset) &&
      Number.isSafeInteger(f.length) &&
      (f.offset as number) >= 0 &&
      (f.length as number) > 0 &&
      (f.encoding === "ascii" || f.encoding === "hex") &&
      typeof f.source === "string" &&
      f.source.trim()
    )
      out.push({
        id: typeof f.id === "string" && f.id ? f.id : `idf-${out.length + 1}`,
        kind: f.kind,
        label: f.label.trim(),
        offset: f.offset as number,
        length: f.length as number,
        encoding: f.encoding,
        source: f.source.trim(),
      });
  }
  return out;
}

function ProfilesPage() {
  const { profiles, ecuTypes, software, deleteProfile, saveProfile, addAudit } = useEcu();
  const [edit, setEdit] = useState<{ p?: ProcessingProfile } | null>(null);
  const [del, setDel] = useState<ProcessingProfile | null>(null);
  const [test, setTest] = useState<ProcessingProfile | null>(null);

  const importJson = async (f?: File) => {
    if (!f) return;
    try {
      const raw = JSON.parse(await f.text()) as Partial<ProcessingProfile>;
      if (
        !raw.name ||
        !raw.ecuTypeId ||
        !Array.isArray(raw.softwareNumbers) ||
        !Array.isArray(raw.calibrationRegions) ||
        !Array.isArray(raw.checksumRules)
      )
        throw new Error("ملف JSON لا يحتوي ملف قواعد صالحاً");
      if (!ecuTypes.some((e) => e.id === raw.ecuTypeId))
        throw new Error("نوع ECU في الملف غير موجود في هذا البرنامج");
      saveProfile({
        name: raw.name,
        ecuTypeId: raw.ecuTypeId,
        softwareNumbers: raw.softwareNumbers,
        calibrationRegions: raw.calibrationRegions,
        identityRegions: raw.identityRegions ?? [],
        checksumRules: raw.checksumRules,
        ...(Array.isArray(raw.identityFields)
          ? { identityFields: sanitizeIdentityFields(raw.identityFields) }
          : {}),
        source: raw.source ?? "",
        notes: raw.notes ?? "",
      });
      addAudit({ action: "rule-create", summary: `استيراد ملف قواعد "${raw.name}"` });
      toast.success("تم استيراد ملف القواعد");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader
        title="قواعد المعالجة"
        sub="لكل نوع ECU ورقم Software: مناطق الخرائط الموثّقة وقواعد Checksum. بدونها تبقى المعالجة مرفوضة."
        actions={
          <>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-semibold hover:bg-muted">
              <Upload className="h-4 w-4" />
              استيراد JSON
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  void importJson(f);
                }}
              />
            </label>
            <Btn onClick={() => setEdit({})}>
              <Plus className="h-4 w-4" />
              ملف قواعد جديد
            </Btn>
          </>
        }
      />
      <Card className="mb-4 p-4 text-xs text-muted-foreground">
        يجب أن تأتي مناطق الخرائط ومواضع Checksum من مصدر موثّق (Map pack / A2L / DAMOS / وثائق
        الشركة). البرنامج يتحقق من أن قواعد Checksum تُعيد إنتاج القيم المخزنة فعلياً في ملفات
        المرجع الحقيقية، ويرفض أي تعديل خارج المناطق المعرّفة. الخوارزميات المتاحة عامة وموثّقة
        (CRC/Sum) فقط؛ الأنظمة ذات Checksum أو توقيع خاص بالمصنّع (مثل كثير من EDC17/MED17/MD1) لا
        يمكن تعريفها هنا وتبقى مرفوضة.
      </Card>
      <div className="space-y-3">
        {profiles.map((p) => {
          const ecu = ecuTypes.find((e) => e.id === p.ecuTypeId);
          const issues = ecu
            ? validateProfileShape(p, ecu.expectedSizeBytes)
            : ["نوع ECU غير موجود"];
          return (
            <Card key={p.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold">{p.name}</span>
                    <span className="rounded-md bg-navy px-2 py-0.5 text-xs text-navy-foreground">
                      <Mono>{ecu?.code ?? "?"}</Mono>
                    </span>
                    {issues.length ? (
                      <span className="rounded-full bg-warning/20 px-2 text-xs font-semibold text-warning-foreground">
                        غير مكتمل
                      </span>
                    ) : (
                      <span className="rounded-full bg-success/12 px-2 text-xs font-semibold text-success">
                        مكتمل بنيوياً
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Software: <Mono>{p.softwareNumbers.join(", ") || "—"}</Mono>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    <Mono>{p.calibrationRegions.length}</Mono> منطقة خرائط ·{" "}
                    <Mono>{p.identityRegions.length}</Mono> منطقة هوية ·{" "}
                    <Mono>{p.checksumRules.length}</Mono> Checksum · المصدر: {p.source || "—"} ·
                    تحديث <Mono>{fmtDate(p.updatedAt)}</Mono>
                  </div>
                  {issues.length > 0 && (
                    <ul className="mt-1 list-disc ps-5 text-xs text-warning-foreground">
                      {issues.slice(0, 4).map((i) => (
                        <li key={i}>{i}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="flex gap-1">
                  <Btn variant="outline" className="px-2 py-1 text-xs" onClick={() => setTest(p)}>
                    <FlaskConical className="h-3.5 w-3.5" />
                    اختبار على المرجع
                  </Btn>
                  <Btn
                    variant="ghost"
                    className="px-2 py-1"
                    aria-label="تصدير"
                    onClick={() =>
                      downloadBytes(
                        new TextEncoder().encode(JSON.stringify(p, null, 2)),
                        `${p.name.replace(/[^A-Za-z0-9]+/g, "_")}.profile.json`,
                      )
                    }
                  >
                    <FileJson className="h-4 w-4" />
                  </Btn>
                  <Btn
                    variant="ghost"
                    className="px-2 py-1"
                    aria-label="تعديل"
                    onClick={() => setEdit({ p })}
                  >
                    <Pencil className="h-4 w-4" />
                  </Btn>
                  <Btn
                    variant="ghost"
                    className="px-2 py-1 text-destructive"
                    aria-label="حذف"
                    onClick={() => setDel(p)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Btn>
                </div>
              </div>
            </Card>
          );
        })}
        {profiles.length === 0 && (
          <Card className="p-10 text-center text-sm text-muted-foreground">
            لا توجد قواعد معالجة بعد — كل عمليات المعالجة مرفوضة حتى تُضاف قواعد موثّقة.
          </Card>
        )}
      </div>
      {edit && <ProfileEditor profile={edit.p} onClose={() => setEdit(null)} />}
      {test && (
        <ProfileTester
          profile={test}
          software={software.filter((s) => s.ecuTypeId === test.ecuTypeId)}
          onClose={() => setTest(null)}
        />
      )}
      <ConfirmModal
        open={!!del}
        onClose={() => setDel(null)}
        onConfirm={() => {
          if (del) {
            deleteProfile(del.id);
            addAudit({ action: "rule-delete", summary: `حذف ملف قواعد "${del.name}"` });
          }
        }}
        text={`حذف ملف القواعد "${del?.name ?? ""}"؟ لن تُحذف أي ملفات BIN.`}
      />
    </>
  );
}

function ProfileTester({
  profile,
  software,
  onClose,
}: {
  profile: ProcessingProfile;
  software: ReturnType<typeof useEcu>["software"];
  onClose(): void;
}) {
  const usable = software.filter(
    (s) => storage.hasBlob(`${s.id}:original`) && storage.hasBlob(`${s.id}:modified`),
  );
  const [recId, setRecId] = useState(
    usable.find((s) =>
      profile.softwareNumbers.some((n) => n.toUpperCase() === s.softwareNumber.toUpperCase()),
    )?.id ??
      usable[0]?.id ??
      "",
  );
  const [checks, setChecks] = useState<TransferCheck[] | null>(null);
  const rec = usable.find((s) => s.id === recId);
  const run = () => {
    const o = rec && storage.getBlob(`${rec.id}:original`);
    const m = rec && storage.getBlob(`${rec.id}:modified`);
    if (!o || !m) {
      toast.error("ملفات المرجع غير محمّلة");
      return;
    }
    setChecks(testProfileOnReference(profile, o, m));
  };
  return (
    <Modal open onClose={onClose} title={`اختبار "${profile.name}" على ملفات مرجع حقيقية`} wide>
      {usable.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          لا توجد سجلات لهذا النوع مع ملفين أصلي ومعدّل محمّلين. ارفعهما من المكتبة أولاً.
        </p>
      ) : (
        <>
          <Field label="سجل المرجع">
            <select
              dir="ltr"
              className={inputCls + " font-mono"}
              value={recId}
              onChange={(e) => {
                setRecId(e.target.value);
                setChecks(null);
              }}
            >
              {usable.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.softwareNumber} — {s.modified?.tag}
                </option>
              ))}
            </select>
          </Field>
          <Btn className="mt-3" onClick={run}>
            <FlaskConical className="h-4 w-4" />
            تشغيل الاختبار
          </Btn>
          {checks && <ChecksList checks={checks} />}
          {rec?.comparison && (
            <details className="mt-4 text-xs">
              <summary className="cursor-pointer font-semibold text-primary">
                فروقات المرجع ({rec.comparison.regions.length} منطقة) — للمراجعة مقابل وثائق الخرائط
              </summary>
              <div className="mt-2 max-h-48 overflow-auto">
                <Mono>
                  {rec.comparison.regions
                    .slice(0, 200)
                    .map((r) => `${toHex(r.offset)} (+${r.length})`)
                    .join("  ")}
                </Mono>
              </div>
              <p className="mt-1 text-warning-foreground">
                لا تُعرّف مناطق الخرائط بنسخ هذه الفروقات: يجب أن تأتي من تعريف الخرائط الموثّق،
                وإلا لن يكشف البرنامج تعديلات غير مقصودة.
              </p>
            </details>
          )}
        </>
      )}
    </Modal>
  );
}

function ProfileEditor({
  profile,
  onClose,
}: {
  profile?: ProcessingProfile | undefined;
  onClose(): void;
}) {
  const { ecuTypes, profiles, saveProfile, addAudit } = useEcu();
  const [name, setName] = useState(profile?.name ?? "");
  const [ecuTypeId, setEcuTypeId] = useState(profile?.ecuTypeId ?? ecuTypes[0]?.id ?? "");
  const [sw, setSw] = useState(profile?.softwareNumbers.join(", ") ?? "");
  const [source, setSource] = useState(profile?.source ?? "");
  const [notes, setNotes] = useState(profile?.notes ?? "");
  const toDraft = (r: NamedRange): RegionDraft => ({
    id: r.id,
    label: r.label,
    start: toHex(r.start),
    end: toHex(r.end),
  });
  const [cal, setCal] = useState<RegionDraft[]>(profile?.calibrationRegions.map(toDraft) ?? []);
  const [ids, setIds] = useState<RegionDraft[]>(profile?.identityRegions.map(toDraft) ?? []);
  const [rules, setRules] = useState<RuleDraft[]>(
    profile?.checksumRules.map((r) => ({
      id: r.id,
      label: r.label,
      algorithm: r.algorithm,
      ranges: fmtRanges(r.ranges),
      storeOffset: toHex(r.storeOffset),
      storeEndian: r.storeEndian,
      complement: r.complement,
    })) ?? [],
  );
  const [idFieldsJson, setIdFieldsJson] = useState(
    profile?.identityFields?.length ? JSON.stringify(profile.identityFields, null, 2) : "",
  );
  const ecu = ecuTypes.find((e) => e.id === ecuTypeId);

  const build = (): ProcessingProfile | string => {
    if (!name.trim()) return "أدخل اسماً لملف القواعد";
    if (!ecuTypeId) return "اختر نوع ECU";
    const softwareNumbers = sw
      .split(/[,;\s]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (!softwareNumbers.length) return "أدخل رقم Software واحداً على الأقل";
    const reg = (d: RegionDraft[], what: string): NamedRange[] | string => {
      const out: NamedRange[] = [];
      for (const r of d) {
        const start = parseHex(r.start);
        const end = parseHex(r.end);
        if (!r.label.trim() || Number.isNaN(start) || Number.isNaN(end))
          return `${what}: اسم أو إزاحة HEX غير صالحة`;
        out.push({ id: r.id, label: r.label.trim(), start, end });
      }
      return out;
    };
    const calibrationRegions = reg(cal, "منطقة خرائط");
    if (typeof calibrationRegions === "string") return calibrationRegions;
    const identityRegions = reg(ids, "منطقة هوية");
    if (typeof identityRegions === "string") return identityRegions;
    const checksumRules: ChecksumRule[] = [];
    for (const r of rules) {
      const ranges = parseRanges(r.ranges);
      const storeOffset = parseHex(r.storeOffset);
      if (
        !r.label.trim() ||
        !ranges.length ||
        ranges.some((x) => Number.isNaN(x.start) || Number.isNaN(x.end)) ||
        Number.isNaN(storeOffset)
      )
        return `Checksum "${r.label || "?"}": قيم غير صالحة`;
      checksumRules.push({
        id: r.id,
        label: r.label.trim(),
        algorithm: r.algorithm,
        ranges,
        storeOffset,
        storeEndian: r.storeEndian,
        complement: r.complement,
      });
    }
    let identityFields: IdentityField[] = [];
    if (idFieldsJson.trim()) {
      try {
        const arr: unknown = JSON.parse(idFieldsJson);
        if (!Array.isArray(arr)) return "حقول الهوية: يجب أن تكون مصفوفة JSON";
        identityFields = sanitizeIdentityFields(arr);
        if (identityFields.length !== arr.length)
          return "حقول الهوية: كل حقل يحتاج kind وlabel وoffset وlength وencoding وsource (مصدر موثّق)";
      } catch {
        return "حقول الهوية: JSON غير صالح";
      }
    }
    const now = new Date().toISOString();
    return {
      id: profile?.id ?? "draft",
      name: name.trim(),
      ecuTypeId,
      softwareNumbers,
      calibrationRegions,
      identityRegions,
      checksumRules,
      ...(identityFields.length ? { identityFields } : {}),
      source: source.trim(),
      notes,
      createdAt: profile?.createdAt ?? now,
      updatedAt: now,
    };
  };
  const draft = build();
  const issues = useMemo(
    () =>
      typeof draft === "string"
        ? [draft]
        : ecu
          ? validateProfileShape(draft, ecu.expectedSizeBytes)
          : [],
    [draft, ecu],
  );

  const save = () => {
    const p = build();
    if (typeof p === "string") {
      toast.error(p);
      return;
    }
    const clash = profiles.find(
      (x) =>
        x.id !== profile?.id &&
        x.ecuTypeId === p.ecuTypeId &&
        x.softwareNumbers.some((n) =>
          p.softwareNumbers.some((m) => m.toUpperCase() === n.toUpperCase()),
        ),
    );
    if (clash) {
      toast.error(`رقم Software مغطى مسبقاً بملف القواعد "${clash.name}" لنفس ECU`);
      return;
    }
    const { createdAt: _c, updatedAt: _u, id: _i, ...rest } = p;
    saveProfile({ ...rest, ...(profile ? { id: profile.id } : {}) });
    addAudit({
      action: profile ? "rule-update" : "rule-create",
      summary: `${profile ? "تعديل" : "إنشاء"} ملف قواعد "${p.name}"${issues.length ? " (مسودة غير مكتملة)" : ""}`,
    });
    toast.success(
      issues.length ? "تم الحفظ كمسودة غير مكتملة — المعالجة ستبقى مرفوضة" : "تم حفظ ملف القواعد",
    );
    onClose();
  };

  return (
    <Modal open onClose={onClose} title={profile ? "تعديل ملف قواعد" : "ملف قواعد جديد"} wide>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="الاسم">
          <input
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="EDC16C39 — 1037xxxxxx"
          />
        </Field>
        <Field label="نوع ECU">
          <select
            dir="ltr"
            className={inputCls + " font-mono"}
            value={ecuTypeId}
            onChange={(e) => setEcuTypeId(e.target.value)}
          >
            {ecuTypes.map((e) => (
              <option key={e.id} value={e.id}>
                {e.code}
              </option>
            ))}
          </select>
        </Field>
        <Field label="أرقام Software (مفصولة بفاصلة)">
          <input
            dir="ltr"
            className={inputCls + " font-mono"}
            value={sw}
            onChange={(e) => setSw(e.target.value)}
            placeholder="1037383736, 1037394520"
          />
        </Field>
        <Field label="مصدر التعريفات" hint="Map pack / A2L / DAMOS / مرجع الوثيقة">
          <input className={inputCls} value={source} onChange={(e) => setSource(e.target.value)} />
        </Field>
        <RegionList
          items={cal}
          set={setCal}
          title="مناطق الخرائط (المعايرة)"
          hint="نطاقات [start, end) بصيغة HEX. يُسمح بنقل التعديلات داخلها فقط، ويجب أن تكون مطابقة للأصلي في الملف الجديد."
        />
        <div className="sm:col-span-2">
          <Field
            label="مواضع معرّفات العتاد/المعايرة الموثّقة (JSON، اختياري)"
            hint='مثال: [{"kind":"hardware","label":"HW","offset":81920,"length":10,"encoding":"ascii","source":"وثيقة X"}] — بدونها يبقى فحص هذين المعرّفين "غير معروف"'
          >
            <textarea
              dir="ltr"
              aria-label="حقول الهوية"
              className={inputCls + " font-mono"}
              rows={3}
              value={idFieldsJson}
              onChange={(e) => setIdFieldsJson(e.target.value)}
            />
          </Field>
        </div>
        <RegionList
          items={ids}
          set={setIds}
          title="مناطق الهوية (اختياري)"
          hint="مثل كتلة تعريف الإصدار؛ يجب أن تطابق المرجع بالبايت."
        />
        <div className="sm:col-span-2">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-sm font-semibold">قواعد Checksum (تُطبّق بالترتيب)</span>
            <Btn
              variant="outline"
              className="px-2 py-1 text-xs"
              onClick={() =>
                setRules([
                  ...rules,
                  {
                    id: uid("cs"),
                    label: "",
                    algorithm: "crc32",
                    ranges: "",
                    storeOffset: "",
                    storeEndian: "be",
                    complement: "none",
                  },
                ])
              }
            >
              <Plus className="h-3.5 w-3.5" />
              إضافة
            </Btn>
          </div>
          <p className="mb-2 text-xs text-muted-foreground">
            تُقبل القاعدة فقط إذا أعادت إنتاج القيمة المخزنة في ملفات المرجع الحقيقية.
          </p>
          <div className="space-y-3">
            {rules.map((r, i) => {
              const set = (patch: Partial<RuleDraft>) =>
                setRules(rules.map((x, k) => (k === i ? { ...x, ...patch } : x)));
              return (
                <div
                  key={r.id}
                  className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-3"
                >
                  <input
                    className={inputCls}
                    placeholder="الاسم"
                    value={r.label}
                    onChange={(e) => set({ label: e.target.value })}
                  />
                  <select
                    dir="ltr"
                    className={inputCls}
                    value={r.algorithm}
                    onChange={(e) => set({ algorithm: e.target.value as ChecksumAlgorithm })}
                  >
                    {(Object.keys(CHECKSUM_ALGORITHMS) as ChecksumAlgorithm[]).map((k) => (
                      <option key={k} value={k}>
                        {CHECKSUM_ALGORITHMS[k].label}
                      </option>
                    ))}
                  </select>
                  <input
                    dir="ltr"
                    className={inputCls + " font-mono"}
                    placeholder="store offset 0x"
                    value={r.storeOffset}
                    onChange={(e) => set({ storeOffset: e.target.value })}
                  />
                  <input
                    dir="ltr"
                    className={inputCls + " font-mono sm:col-span-3"}
                    placeholder="0x0-0x8000, 0x10000-0x20000"
                    value={r.ranges}
                    onChange={(e) => set({ ranges: e.target.value })}
                  />
                  <select
                    dir="ltr"
                    className={inputCls}
                    value={r.storeEndian}
                    onChange={(e) => set({ storeEndian: e.target.value as "be" | "le" })}
                  >
                    <option value="be">Big-endian</option>
                    <option value="le">Little-endian</option>
                  </select>
                  <select
                    dir="ltr"
                    className={inputCls}
                    value={r.complement}
                    onChange={(e) => set({ complement: e.target.value as ChecksumComplement })}
                  >
                    <option value="none">No complement</option>
                    <option value="ones">One's complement</option>
                    <option value="twos">Two's complement</option>
                  </select>
                  <Btn
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => setRules(rules.filter((_, k) => k !== i))}
                  >
                    <Trash2 className="h-4 w-4" />
                    حذف
                  </Btn>
                </div>
              );
            })}
          </div>
        </div>
        <div className="sm:col-span-2">
          <Field label="ملاحظات">
            <textarea
              rows={2}
              className={inputCls}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </div>
      </div>
      {issues.length > 0 && (
        <ul className="mt-3 list-disc ps-5 text-xs text-warning-foreground">
          {issues.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Btn variant="outline" onClick={onClose}>
          إلغاء
        </Btn>
        <Btn onClick={save}>حفظ</Btn>
      </div>
    </Modal>
  );
}

function RegionList({
  items,
  set,
  title,
  hint,
}: {
  items: RegionDraft[];
  set(v: RegionDraft[]): void;
  title: string;
  hint: string;
}) {
  return (
    <div className="sm:col-span-2">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm font-semibold">{title}</span>
        <Btn
          variant="outline"
          className="px-2 py-1 text-xs"
          onClick={() => set([...items, { id: uid("rg"), label: "", start: "", end: "" }])}
        >
          <Plus className="h-3.5 w-3.5" />
          إضافة
        </Btn>
      </div>
      <p className="mb-2 text-xs text-muted-foreground">{hint}</p>
      <div className="space-y-2">
        {items.map((r, i) => (
          <div key={r.id} className="grid grid-cols-[1fr_7rem_7rem_auto] gap-2">
            <input
              className={inputCls}
              placeholder="الاسم"
              value={r.label}
              onChange={(e) =>
                set(items.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))
              }
            />
            <input
              dir="ltr"
              className={inputCls + " font-mono"}
              placeholder="start 0x"
              value={r.start}
              onChange={(e) =>
                set(items.map((x, k) => (k === i ? { ...x, start: e.target.value } : x)))
              }
            />
            <input
              dir="ltr"
              className={inputCls + " font-mono"}
              placeholder="end 0x"
              value={r.end}
              onChange={(e) =>
                set(items.map((x, k) => (k === i ? { ...x, end: e.target.value } : x)))
              }
            />
            <Btn
              variant="ghost"
              className="px-2"
              aria-label="حذف"
              onClick={() => set(items.filter((_, k) => k !== i))}
            >
              <X className="h-4 w-4" />
            </Btn>
          </div>
        ))}
      </div>
    </div>
  );
}
