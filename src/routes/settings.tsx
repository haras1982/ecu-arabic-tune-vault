import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { Database, RotateCcw, ShieldCheck, Cog, Download, FileCheck2 } from "lucide-react";
import { toast } from "sonner";
import {
  createBackupFromBrowser,
  sha256Hex,
  verifyBackup,
  type BackupVerification,
} from "@/services/ecuBackup";
import { useEcu } from "@/lib/ecu/store";
import { Btn, Card, Mono, PageHeader } from "@/components/ecu/ui";
import { LicenseCard, PinCard, WorkshopNameCard } from "@/components/settings/AccountSections";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { title: "الإعدادات وبنية المحرك — ECU Master Lab" },
      { name: "description", content: "قواعد التحقق وبنية محرك المعالجة وطبقة التخزين." },
      { property: "og:title", content: "الإعدادات وبنية المحرك — ECU Master Lab" },
      { property: "og:description", content: "قواعد التحقق وبنية محرك معالجة ملفات ECU." },
    ],
  }),
  component: SettingsPage,
});

const RULES = [
  "لا يُعتمد على رقم Software وحده: يجب تطابق رقم Software + نوع ECU + الحجم بالبايت + بصمة SHA-256 للملف الأصلي المرجعي.",
  "أي اختلاف في المحتوى عن الأصلي المرجعي يمنع نقل التعديل، وتُعرض الفروقات الحقيقية بالبايت للمراجعة فقط.",
  "لا معالجة بدون ملف قواعد (مناطق خرائط + Checksum) لنفس نوع ECU ورقم Software، يُضاف من صفحة قواعد المعالجة دون تعديل الكود.",
  "قواعد Checksum تُقبل فقط إذا أعادت إنتاج القيم المخزنة في ملفات المرجع الحقيقية، وتُعاد كتابتها على الناتج ثم يُتحقق منها.",
  "الملف الناتج يُبنى من الملف الجديد: تُنقل بايتات المعايرة فقط، ويجب أن تكون خرائط الملف الجديد مطابقة للأصلي المرجعي.",
  "أي تعديل في المرجع خارج مناطق الخرائط المعرّفة يمنع المعالجة.",
  "تعديلات الانبعاثات والسلامة والتشخيص (DPF/EGR/AdBlue/DTC…) محظورة.",
  "الملفات الأصلية محمية للقراءة فقط ولا يمكن استبدالها أو تعديلها.",
  "كل عملية فحص أو معالجة تُسجل مع بصمات التدقيق.",
];

interface BackupReport {
  title: string;
  fileName: string;
  zipSha256: string;
  zipBytes: number;
  verification: BackupVerification;
}

function BackupCard() {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<BackupReport | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function exportBackup() {
    setBusy(true);
    setFailure(null);
    try {
      const { bytes, fileName } = await createBackupFromBrowser();
      // Read the produced archive back and verify it before offering it as a valid backup.
      const verification = await verifyBackup(bytes);
      const zipSha256 = await sha256Hex(bytes);
      setReport({
        title: "نتيجة التصدير",
        fileName,
        zipSha256,
        zipBytes: bytes.length,
        verification,
      });
      if (!verification.ok) {
        toast.error("فشل التحقق من النسخة الاحتياطية — لم يتم تنزيلها.");
        return;
      }
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/zip" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success("تم تصدير النسخة الاحتياطية والتحقق منها");
    } catch (e) {
      setFailure(`تعذر التصدير: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function verifyFile(file: File) {
    setBusy(true);
    setFailure(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const verification = await verifyBackup(bytes);
      setReport({
        title: "نتيجة التحقق من الملف",
        fileName: file.name,
        zipSha256: await sha256Hex(bytes),
        zipBytes: bytes.length,
        verification,
      });
    } catch (e) {
      setFailure(`تعذر قراءة الملف: ${(e as Error).message}`);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const v = report?.verification;
  return (
    <Card className="p-5 lg:col-span-2" data-testid="backup-card">
      <div className="mb-3 flex items-center gap-2 font-bold">
        <Download className="h-5 w-5 text-primary" />
        نسخة احتياطية كاملة
      </div>
      <p className="text-sm text-muted-foreground">
        تصدير كل بيانات هذا المتصفح (السجلات في localStorage وملفات BIN في IndexedDB) في ملف ZIP
        واحد مع بصمة SHA-256 لكل ملف. العملية للقراءة فقط ولا تغيّر ولا تحذف أي بيانات.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Btn onClick={exportBackup} disabled={busy} data-testid="backup-export">
          <Download className="h-4 w-4" />
          تصدير نسخة احتياطية كاملة
        </Btn>
        <Btn
          variant="outline"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          data-testid="backup-verify-btn"
        >
          <FileCheck2 className="h-4 w-4" />
          التحقق من ملف نسخة احتياطية
        </Btn>
        <input
          ref={fileRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          data-testid="backup-verify-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void verifyFile(f);
          }}
        />
      </div>
      {failure && (
        <p className="mt-3 text-sm font-semibold text-destructive" data-testid="backup-failure">
          {failure}
        </p>
      )}
      {report && v && (
        <div
          className="mt-4 space-y-2 rounded-lg border border-border p-4 text-sm"
          data-testid="backup-report"
        >
          <div className="font-bold" data-testid="backup-status">
            {report.title}: {v.ok ? "سليمة ✔" : "فشل ✘"}
          </div>
          <dl className="grid gap-1 sm:grid-cols-2">
            <div>
              الملف: <Mono>{report.fileName}</Mono>
            </div>
            <div>
              حجم الأرشيف: <Mono>{report.zipBytes}</Mono> بايت
            </div>
            <div className="sm:col-span-2">
              SHA-256 للأرشيف: <Mono>{report.zipSha256}</Mono>
            </div>
            {v.counts && (
              <div className="sm:col-span-2" data-testid="backup-counts">
                السجلات: <Mono>{v.counts.ecuTypes}</Mono> نوع ECU · <Mono>{v.counts.software}</Mono>{" "}
                سوفت وير · <Mono>{v.counts.logs}</Mono> عملية · <Mono>{v.counts.profiles}</Mono> ملف
                قواعد · <Mono>{v.counts.audit}</Mono> سطر تدقيق ·{" "}
                <Mono>{v.counts.comparisons}</Mono> مقارنة محفوظة
              </div>
            )}
            <div className="sm:col-span-2" data-testid="backup-files">
              ملفات BIN: <Mono>{v.files.verified}</Mono> من <Mono>{v.files.total}</Mono> تم التحقق
              من بصمتها ({v.files.bytes} بايت)
            </div>
            <div className="sm:col-span-2">
              مطابقة السجلات: <Mono>{v.crossCheck.present}</Mono> من{" "}
              <Mono>{v.crossCheck.expectedFromMetadata}</Mono> ملف مذكور في السجلات موجود في النسخة
            </div>
          </dl>
          {v.errors.length > 0 && (
            <ul className="list-disc ps-5 text-destructive" data-testid="backup-errors">
              {v.errors.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
          {v.warnings.length > 0 && (
            <ul className="list-disc ps-5 text-muted-foreground" data-testid="backup-warnings">
              {v.warnings.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function SettingsPage() {
  const { resetAll, ecuTypes, software, logs, blobsHydrated } = useEcu();
  return (
    <>
      <PageHeader title="الإعدادات وبنية المحرك" />
      <div className="grid gap-6 lg:grid-cols-2">
        <LicenseCard />
        <WorkshopNameCard />
        <PinCard />
        <Card className="p-5">
          <div className="mb-3 flex items-center gap-2 font-bold">
            <ShieldCheck className="h-5 w-5 text-primary" />
            قواعد التحقق الصارمة
          </div>
          <ul className="space-y-2 text-sm">
            {RULES.map((r) => (
              <li key={r} className="flex gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                {r}
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-5">
          <div className="mb-3 flex items-center gap-2 font-bold">
            <Cog className="h-5 w-5 text-primary" />
            بنية المحرك
          </div>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt>محرك المعالجة</dt>
              <dd>
                <Mono>src/services/ecuProcessingEngine.ts</Mono>
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>طبقة التخزين</dt>
              <dd>
                <Mono>src/services/ecuStorageService.ts</Mono>
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>المعالجة</dt>
              <dd>محلياً داخل المتصفح</dd>
            </div>
            <div className="flex justify-between">
              <dt>التجزئة</dt>
              <dd>
                <Mono>SHA-256 (WebCrypto)</Mono>
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">
            بيانات السجلات تُحفظ في localStorage، ومحتوى ملفات BIN في IndexedDB على هذا
            المتصفح/الجهاز فقط (لا مزامنة سحابية).{" "}
            {blobsHydrated
              ? "التخزين الدائم للملفات مفعّل."
              : "التخزين الدائم للملفات غير متاح في هذا المتصفح — الملفات تبقى للجلسة الحالية فقط."}
          </p>
        </Card>
        <Card className="p-5 lg:col-span-2">
          <div className="mb-3 flex items-center gap-2 font-bold">
            <Database className="h-5 w-5 text-primary" />
            البيانات
          </div>
          <p className="text-sm text-muted-foreground">
            <Mono>{ecuTypes.length}</Mono> نوع ECU · <Mono>{software.length}</Mono> سوفت وير ·{" "}
            <Mono>{logs.length}</Mono> عملية
          </p>
          <Btn
            variant="danger"
            className="mt-4"
            onClick={() => {
              if (
                confirm(
                  "سيتم حذف كل سجلات Software والعمليات والإبقاء على أنواع ECU الافتراضية فقط. متابعة؟",
                )
              ) {
                resetAll();
                toast.success("تمت إعادة التعيين");
              }
            }}
          >
            <RotateCcw className="h-4 w-4" />
            إعادة تعيين البيانات
          </Btn>
        </Card>
        <BackupCard />
      </div>
    </>
  );
}
