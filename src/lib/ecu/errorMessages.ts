/**
 * User-facing error messages in three parts: what happened, why, and what to do next.
 * Pure data + helpers (no React) so pages and tests share the same wording.
 */
import type { MatchOutcome, SoftwareRecord } from "@/services/ecuTypes";
import type { TransferDecision } from "@/services/ecuProcessingEngine";

export interface ExplainedError {
  /** ما حدث */
  what: string;
  /** السبب */
  why: string;
  /** الإجراء التالي */
  next: string;
}

export type KnownErrorCode =
  | "sw-not-found"
  | "sw-not-in-library"
  | "same-sw-different-file"
  | "reference-match-blocked"
  | "modified-incompatible"
  | "modified-size-mismatch"
  | "modified-identical"
  | "duplicate-record"
  | "no-profile"
  | "multiple-profiles"
  | "reference-missing"
  | "invalid-file"
  | "file-read-failed"
  | "missing-field";

export const KNOWN_ERRORS: Record<KnownErrorCode, ExplainedError> = {
  "sw-not-found": {
    what: "لم يُعثر على رقم البرنامج (Software) في الملف.",
    why: "لا يحتوي محتوى الملف على رقم Software بصيغة Bosch معروفة؛ قد يكون الملف تالفاً، أو قراءة جزئية، أو من نوع ECU لا يدعمه التعرّف التلقائي. اسم الملف لا يُستخدم في القرار.",
    next: "تأكد من أن الملف قراءة كاملة من الجهاز، أو أضف السجل يدوياً في المكتبة مع رقم Software الصحيح ثم أعد الفحص.",
  },
  "sw-not-in-library": {
    what: "لم يتم العثور على سوفت وير مسجل بهذا الرقم.",
    why: "رقم Software المستخرج من محتوى الملف لا يطابق أي سجل محفوظ في المكتبة. اسم الملف لا يُستخدم في المطابقة.",
    next: "أضف هذا السوفت وير إلى المكتبة مع ملفه الأصلي والمعدّل، ثم أعد فحص الملف.",
  },
  "same-sw-different-file": {
    what: "الملف من السوفت وير نفسه لكنه ليس النسخة المرجعية المحفوظة.",
    why: "رقم Software داخل الملف يطابق سجلاً في المكتبة، لكن بصمة SHA-256 للملف تختلف عن بصمة الملف الأصلي المحفوظ، أي أن المحتوى مختلف.",
    next: "لن يُقبل الملف تلقائياً. راجع الفروقات مع المرجع؛ لا تتم المعالجة إلا بقاعدة معالجة موثّقة لهذا ECU/Software وبعد اجتياز كل الفحوص.",
  },
  "reference-match-blocked": {
    what: "الملف مطابق للنسخة المرجعية المحفوظة، لكن المعالجة متوقفة.",
    why: "رقم Software وبصمة SHA-256 يطابقان المرجع، لكن بيانات السجل غير مكتملة (انظر التفاصيل أدناه).",
    next: "افتح السجل في المكتبة وأكمل ما ينقصه (الملف المعدّل أو نوع ECU)، ثم أعد الفحص.",
  },
  "modified-incompatible": {
    what: "الملف غير متوافق مع السجل المرجعي.",
    why: "رقم Software موجود في المكتبة، لكن خصائص الملف لا تطابق المرجع (انظر التفاصيل أدناه).",
    next: "راجع الأسباب المذكورة؛ تأكد من أن الملف من نفس نوع ECU وبنفس الحجم، أو افتح السجل في المكتبة لمقارنته بالمرجع.",
  },
  "modified-size-mismatch": {
    what: "الملف المعدّل غير متوافق مع الملف الأصلي.",
    why: "حجم الملف المعدّل يختلف عن حجم الملف الأصلي بالبايت؛ الملفان يجب أن يكونا قراءة لنفس الذاكرة.",
    next: "اختر ملفاً معدّلاً بنفس حجم الأصلي تماماً (نفس نوع ECU ونفس منطقة القراءة).",
  },
  "modified-identical": {
    what: "الملف المعدّل غير متوافق: لا يحتوي أي تعديل.",
    why: "بصمة SHA-256 للملف المعدّل مطابقة للملف الأصلي، أي أنه نسخة منه.",
    next: "اختر الملف المعدّل الصحيح (الذي يحتوي التعديلات) بدلاً من نسخة الأصلي.",
  },
  "duplicate-record": {
    what: "تعذّر الحفظ: السجل مكرر.",
    why: "رقم Software هذا مسجّل مسبقاً في سجل آخر في المكتبة.",
    next: "ابحث عن الرقم في المكتبة وعدّل السجل الموجود، أو أرفق الملف كملف مرجعي تحته بدلاً من إنشاء سجل جديد.",
  },
  "no-profile": {
    what: "المعالجة محظورة: لا توجد قاعدة معالجة.",
    why: "لا يوجد ملف قواعد معالجة (مناطق الخرائط + قواعد Checksum موثّقة) لهذا النوع من ECU وهذا الرقم.",
    next: "أنشئ قاعدة معالجة لهذا ECU/Software من صفحة قواعد المعالجة، ثم أعد فحص الملف.",
  },
  "multiple-profiles": {
    what: "المعالجة محظورة: أكثر من قاعدة معالجة.",
    why: "توجد عدة قواعد معالجة لنفس ECU/Software، ولا يختار البرنامج واحدة منها تلقائياً.",
    next: "احذف القواعد الزائدة أو ادمجها في صفحة قواعد المعالجة بحيث تبقى قاعدة واحدة فقط.",
  },
  "reference-missing": {
    what: "تعذّر إكمال الفحص: ملفات المرجع غير متوفرة.",
    why: "الملف الأصلي أو المعدّل المرجعي غير محمّل في التخزين المحلي لهذا المتصفح.",
    next: "افتح السجل في المكتبة وأعد رفع الملف الأصلي والمعدّل، ثم أعد الفحص.",
  },
  "invalid-file": {
    what: "تم رفض الملف.",
    why: "الملف لا يستوفي شروط ملفات BIN المقبولة.",
    next: "اختر ملف قراءة ECU صالحاً بامتداد .bin وأعد المحاولة.",
  },
  "file-read-failed": {
    what: "تعذّرت قراءة الملف.",
    why: "حدث خطأ أثناء قراءة الملف من الجهاز.",
    next: "أعد اختيار الملف؛ إن كان على هاتف أو تخزين سحابي فانسخه إلى الجهاز أولاً ثم أعد المحاولة.",
  },
  "missing-field": {
    what: "تعذّر الحفظ: بيانات ناقصة.",
    why: "حقل مطلوب فارغ.",
    next: "أكمل الحقل المطلوب ثم اضغط حفظ.",
  },
};

/** Known error with an optional specific cause (e.g. the underlying message) replacing the generic one. */
export function explain(code: KnownErrorCode, why?: string | undefined): ExplainedError {
  const base = KNOWN_ERRORS[code];
  return why?.trim() ? { ...base, why: why.trim() } : base;
}

/** Plain-text form used in toasts and logs. */
export function formatExplained(e: ExplainedError): { title: string; description: string } {
  return { title: e.what, description: `السبب: ${e.why}\nالإجراء التالي: ${e.next}` };
}

/** Explains a non-matching processor outcome (B or C), from content identity only. Returns null for A/S. */
export function explainOutcome(out: MatchOutcome): ExplainedError | null {
  if (out.kind === "B") return KNOWN_ERRORS["sw-not-in-library"];
  if (out.kind !== "C") return null;
  const a = out.analysis;
  if (!a.readable) return explain("invalid-file", a.error);
  switch (out.identity.status) {
    case "no-content-sw":
      return KNOWN_ERRORS["sw-not-found"];
    case "not-registered":
      return KNOWN_ERRORS["sw-not-in-library"];
    case "reference-match":
      return KNOWN_ERRORS["reference-match-blocked"];
    case "same-sw-different-file":
      return KNOWN_ERRORS["same-sw-different-file"];
  }
}

/** Explains why a transfer decision blocks processing because of profiles; null otherwise. */
export function explainDecision(
  decision: TransferDecision | null,
  record: SoftwareRecord | undefined,
  profileCount: number,
): ExplainedError | null {
  if (!record) return null;
  if (!decision) return KNOWN_ERRORS["reference-missing"];
  if (decision.profile) return null;
  return profileCount > 1 ? KNOWN_ERRORS["multiple-profiles"] : KNOWN_ERRORS["no-profile"];
}
