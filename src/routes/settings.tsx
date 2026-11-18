import { createFileRoute } from "@tanstack/react-router";
import { Database, RotateCcw, ShieldCheck, Cog } from "lucide-react";
import { toast } from "sonner";
import { useEcu } from "@/lib/ecu/store";
import { Btn, Card, Mono, PageHeader } from "@/components/ecu/ui";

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

function SettingsPage() {
  const { resetAll, ecuTypes, software, logs, blobsHydrated } = useEcu();
  return (
    <>
      <PageHeader title="الإعدادات وبنية المحرك" />
      <div className="grid gap-6 lg:grid-cols-2">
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
      </div>
    </>
  );
}
