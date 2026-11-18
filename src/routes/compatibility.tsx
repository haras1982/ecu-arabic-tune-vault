import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, CircleHelp, Loader2, ShieldCheck, UploadCloud, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useEcu, storage } from "@/lib/ecu/store";
import { Btn, Card, Field, Mono, PageHeader, inputCls } from "@/components/ecu/ui";
import { evaluateCompatibility } from "@/services/ecuCompatibility";
import { formatSize, inspectContent, validateBinFile } from "@/services/ecuProcessingEngine";
import { COMPAT_VERDICT_LABELS, type CompatResult, type SoftwareRecord } from "@/services/ecuTypes";

export const Route = createFileRoute("/compatibility")({
  head: () => ({
    meta: [
      { title: "فحص التوافق — ECU Master Lab" },
      { name: "description", content: "قرار توافق متعدد المستويات مع عرض الأدلة لكل مستوى." },
    ],
  }),
  component: CompatibilityPage,
});

const verdictStyle: Record<CompatResult["verdict"], { cls: string; icon: typeof CheckCircle2 }> = {
  compatible: { cls: "border-success/40 bg-success/5 text-success", icon: CheckCircle2 },
  conditional: { cls: "border-warning/50 bg-accent text-warning-foreground", icon: CircleHelp },
  rejected: { cls: "border-destructive/40 bg-destructive/5 text-destructive", icon: XCircle },
  unknown: { cls: "border-border bg-muted text-muted-foreground", icon: CircleHelp },
};
const levelIcon = { pass: CheckCircle2, fail: XCircle, unknown: CircleHelp } as const;
const levelColor = {
  pass: "text-success",
  fail: "text-destructive",
  unknown: "text-muted-foreground",
} as const;

function CompatibilityPage() {
  const { software, ecuTypes, profiles, addAudit } = useEcu();
  const [recId, setRecId] = useState("");
  const [file, setFile] = useState<{ name: string; data: Uint8Array } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CompatResult | null>(null);

  const rec = software.find((s) => s.id === recId);
  const withRef = software.filter((s) => s.original?.hasData);

  const pick = async (f?: File) => {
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
    setFile({ name: f.name.trim(), data });
    setResult(null);
  };

  const run = () => {
    if (!file || !rec) {
      toast.error("اختر سجلاً مرجعياً وملفاً جديداً");
      return;
    }
    const ecu = ecuTypes.find((e) => e.id === rec.ecuTypeId);
    if (!ecu) {
      toast.error("نوع ECU للسجل غير موجود");
      return;
    }
    const reference = storage.getBlob(`${rec.id}:original`);
    setBusy(true);
    try {
      const r = evaluateCompatibility({
        input: file.data,
        inputName: file.name,
        reference,
        referenceMeta: rec.original ?? null,
        record: rec as SoftwareRecord,
        ecu,
        profiles,
        intentTag: rec.modified?.tag ?? "inspection",
        intentNotes: rec.notes,
      });
      setResult(r);
      addAudit({
        action: "compatibility",
        summary: `فحص توافق ${file.name} مع ${rec.softwareNumber}: ${COMPAT_VERDICT_LABELS[r.verdict]}`,
        fileNames: [file.name],
        outcome: r.verdict,
      });
      if (r.verdict === "rejected")
        addAudit({
          action: "reject",
          summary: `رفض ${file.name}: ${r.summary}`,
          fileNames: [file.name],
        });
    } finally {
      setBusy(false);
    }
  };

  const vs = result ? verdictStyle[result.verdict] : null;

  return (
    <>
      <PageHeader
        title="فحص التوافق"
        sub="قرار مستقل عن المقارنة — كل مستوى يُقيَّم على حدة مع عرض الأدلة"
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <Field label="السجل المرجعي (من المكتبة)">
            <select
              dir="rtl"
              className={inputCls}
              value={recId}
              onChange={(e) => {
                setRecId(e.target.value);
                setResult(null);
              }}
            >
              <option value="">—</option>
              {withRef.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.softwareNumber} · {ecuTypes.find((e) => e.id === s.ecuTypeId)?.code}
                </option>
              ))}
            </select>
          </Field>
          {recId && !rec?.original?.hasData && (
            <p className="mt-2 text-xs text-warning-foreground">
              بيانات الملف الأصلي غير محمّلة؛ ستُقيَّم المستويات المعتمدة على المحتوى كـ"غير معروف".
            </p>
          )}
        </Card>
        <Card className="p-5">
          {file ? (
            <div className="text-xs">
              <Mono className="font-semibold">{file.name}</Mono>
              <div className="text-muted-foreground">
                <Mono>{formatSize(file.data.length)}</Mono>
              </div>
              <Btn
                variant="outline"
                className="mt-2 px-2 py-1"
                onClick={() => {
                  setFile(null);
                  setResult(null);
                }}
              >
                تغيير
              </Btn>
            </div>
          ) : (
            <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-input p-5 text-center text-sm hover:border-primary">
              <UploadCloud className="h-6 w-6 text-primary" />
              الملف الجديد للفحص
              <input
                type="file"
                accept=".bin,.BIN,.ori,.mod,application/octet-stream,*/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  void pick(f);
                }}
              />
            </label>
          )}
        </Card>
      </div>
      <Btn className="mt-4" disabled={!file || !recId || busy} onClick={run}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
        افحص التوافق
      </Btn>

      {result && vs && (
        <Card className={"mt-5 p-5 " + vs.cls}>
          <div className="flex items-center gap-2 text-lg font-bold">
            <vs.icon className="h-6 w-6" />
            {COMPAT_VERDICT_LABELS[result.verdict]}
          </div>
          <p className="mt-1 text-sm text-foreground">{result.summary}</p>
          <ul className="mt-4 space-y-2">
            {result.levels.map((l) => {
              const Icon = levelIcon[l.status];
              return (
                <li key={l.id} className="flex gap-2 rounded-lg border border-border bg-card p-2.5">
                  <Icon className={"mt-0.5 h-4 w-4 shrink-0 " + levelColor[l.status]} />
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground">
                      {l.label}
                      {l.gating && (
                        <span className="ms-2 rounded bg-muted px-1 text-[10px] text-muted-foreground">
                          حاسم
                        </span>
                      )}
                    </div>
                    <div className="break-words text-xs text-muted-foreground">{l.detail}</div>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-warning-foreground">
            التوافق لا يعني اعتماد سلامة المعايرة على السيارة؛ التحقق المهني مطلوب دائماً قبل
            الكتابة.
          </p>
        </Card>
      )}
    </>
  );
}
