import { Link } from "@tanstack/react-router";
import { CheckCircle2, Library } from "lucide-react";
import { Card, Mono } from "@/components/ecu/ui";
import type { Recognition } from "@/lib/ecu/recognition";

/** Green "file recognised" card. Shown whenever the content software number matches a library record. */
export function RecognitionCard({ r }: { r: Recognition }) {
  return (
    <Card className="border-success/40 bg-success/5 p-5" data-testid="recognition-card">
      <div className="flex items-center gap-2 text-lg font-bold text-success">
        <CheckCircle2 className="h-6 w-6" />
        تم التعرف على الملف
      </div>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">رقم Software</dt>
          <dd data-testid="rec-sw">
            <Mono className="font-bold">{r.softwareNumber}</Mono>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">نوع ECU (رمز التحكم)</dt>
          <dd data-testid="rec-ecu">
            <Mono>{r.ecuCode ?? "غير معروف"}</Mono>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">الماركة</dt>
          <dd data-testid="rec-brand">{r.brand || "غير محددة"}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        التعرف مبني على رقم Software داخل محتوى الملف فقط
        {r.sameBytesAsReference
          ? "؛ والملف مطابق أيضاً بالبايت للنسخة المرجعية المحفوظة."
          : "؛ محتوى الملف يختلف عن النسخة المرجعية المحفوظة (انظر حالة المعالجة)."}
      </p>
      <Link
        to="/library"
        search={{ q: r.record.softwareNumber }}
        className="mt-3 inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-sm font-semibold hover:bg-muted"
      >
        <Library className="h-4 w-4" />
        فتح السجل في المكتبة
      </Link>
    </Card>
  );
}
