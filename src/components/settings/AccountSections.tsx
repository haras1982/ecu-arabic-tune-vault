import { useState } from "react";
import { BadgeCheck, Copy, Download, KeyRound, Lock, Store } from "lucide-react";
import { toast } from "sonner";
import { Btn, Card, Mono } from "@/components/ecu/ui";
import { useLicense } from "@/components/license/LicenseGate";
import {
  DEFAULT_WORKSHOP_NAME,
  MAX_WORKSHOP_NAME,
  clearPin,
  isValidPin,
  lockApp,
  setPin,
  setWorkshopName,
  usePinEnabled,
  useWorkshopName,
  verifyPin,
} from "@/lib/app/prefs";
import { promptInstall, useInstallState } from "@/lib/app/install";
import type { LicenseInfo } from "@/lib/license/client";

const PLAN_LABEL = { monthly: "شهري", annual: "سنوي", lifetime: "مدى الحياة" } as const;
const day = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) + " UTC" : "—");

export function describeStatus(info: LicenseInfo | null): { label: string; detail: string } {
  if (!info) return { label: "غير معروفة", detail: "تعذّر التحقق من الخادم ولا توجد حالة محفوظة." };
  if (info.status === "active") {
    const plan = info.plan ? PLAN_LABEL[info.plan] : "";
    return {
      label: `مرخّص${plan ? ` — ${plan}` : ""}`,
      detail:
        info.plan === "lifetime" || !info.expiresAt
          ? "بدون تاريخ انتهاء."
          : `ينتهي في ${day(info.expiresAt)}`,
    };
  }
  if (info.status === "trial")
    return { label: "فترة تجريبية", detail: `تنتهي في ${day(info.trialEndsAt)}` };
  if (info.status === "revoked") return { label: "ترخيص ملغى", detail: "تواصل مع الإدارة." };
  return { label: "منتهية", detail: "فعّل كود ترخيص للمتابعة." };
}

export function LicenseCard() {
  const { deviceId, info, source, activate } = useLicense();
  const { installed } = useInstallState();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showManual, setShowManual] = useState(false);
  const st = describeStatus(info);

  async function copyId() {
    try {
      await navigator.clipboard.writeText(deviceId);
      toast.success("تم نسخ معرّف الجهاز");
    } catch {
      toast.error("تعذّر النسخ تلقائياً — حدّد المعرّف وانسخه يدوياً.");
    }
  }
  async function onActivate() {
    if (!key.trim() || busy) return;
    setBusy(true);
    setError("");
    const r = await activate(key);
    setBusy(false);
    if (r.ok) {
      setKey("");
      toast.success("تم التفعيل بنجاح");
    } else setError(r.error);
  }
  async function onInstall() {
    const r = await promptInstall();
    if (r === "manual") setShowManual(true);
    else if (r === "accepted") toast.success("جارٍ تثبيت البرنامج");
  }

  return (
    <Card className="p-5 lg:col-span-2" data-testid="license-card">
      <div id="license" className="mb-3 flex items-center gap-2 font-bold">
        <KeyRound className="h-5 w-5 text-primary" />
        ترخيص البرنامج والتفعيل
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-3 text-sm">
          <div>
            <div className="text-xs text-muted-foreground">
              معرّف الجهاز (أرسله للإدارة لتفعيل الترخيص)
            </div>
            <div className="mt-1 flex items-center gap-2">
              <Mono className="flex-1 select-all rounded-md bg-muted px-3 py-2 text-sm">
                {deviceId || "…"}
              </Mono>
              <Btn variant="outline" onClick={() => void copyId()} disabled={!deviceId}>
                <Copy className="h-4 w-4" /> نسخ المعرّف
              </Btn>
            </div>
          </div>
          <div data-testid="license-status">
            <div className="text-xs text-muted-foreground">حالة الاشتراك</div>
            <div className="mt-1 flex items-center gap-2 font-semibold">
              <BadgeCheck className="h-4 w-4 text-primary" />
              {st.label}
            </div>
            <div className="text-xs text-muted-foreground">{st.detail}</div>
            {source === "cache" && (
              <div className="mt-1 text-xs text-muted-foreground">
                لا يوجد اتصال بالخادم — تُعرض آخر حالة محفوظة على الجهاز.
              </div>
            )}
          </div>
        </div>
        <div className="space-y-2">
          <label className="text-xs text-muted-foreground" htmlFor="license-key">
            كود التفعيل
          </label>
          <input
            id="license-key"
            dir="ltr"
            value={key}
            onChange={(e) => setKey(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === "Enter" && void onActivate()}
            placeholder="ECU-XXXX-XXXX-XXXX-XXXX"
            className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm"
          />
          <Btn onClick={() => void onActivate()} disabled={busy || !key.trim()} className="w-full">
            {busy ? "جارٍ التفعيل…" : "تفعيل الآن"}
          </Btn>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </div>
      <div className="mt-5 border-t border-border pt-4">
        {installed ? (
          <p className="text-sm text-muted-foreground">البرنامج مثبّت على هذا الجهاز.</p>
        ) : (
          <>
            <Btn variant="navy" onClick={() => void onInstall()}>
              <Download className="h-4 w-4" />
              تثبيت البرنامج على هذا الجهاز (Install App)
            </Btn>
            {showManual && (
              <p className="mt-2 text-xs text-muted-foreground" data-testid="install-manual">
                المتصفح لا يعرض نافذة التثبيت تلقائياً. في Chrome/Edge: القائمة ⋮ ← «تثبيت التطبيق»
                أو «إضافة إلى الشاشة الرئيسية». في Safari (iPhone/iPad): زر المشاركة ← «إضافة إلى
                الشاشة الرئيسية».
              </p>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

export function WorkshopNameCard() {
  const current = useWorkshopName();
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? (current === DEFAULT_WORKSHOP_NAME ? "" : current);
  function save() {
    setWorkshopName(value);
    setDraft(null);
    toast.success("تم حفظ الاسم");
  }
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center gap-2 font-bold">
        <Store className="h-5 w-5 text-primary" />
        اسم البرنامج / الورشة
      </div>
      <p className="mb-2 text-xs text-muted-foreground">
        يظهر في الشريط العلوي والقائمة الجانبية بدل «{DEFAULT_WORKSHOP_NAME}». يُحفظ على هذا الجهاز.
      </p>
      <input
        value={value}
        maxLength={MAX_WORKSHOP_NAME}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && save()}
        placeholder="مثال: مركز تونس لتعديل المحركات"
        aria-label="اسم البرنامج أو الورشة"
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
      />
      <div className="mt-3 flex gap-2">
        <Btn onClick={save}>حفظ الاسم</Btn>
        {current !== DEFAULT_WORKSHOP_NAME && (
          <Btn
            variant="outline"
            onClick={() => {
              setWorkshopName("");
              setDraft(null);
            }}
          >
            استعادة الافتراضي
          </Btn>
        )}
      </div>
    </Card>
  );
}

export function PinCard() {
  const enabled = usePinEnabled();
  const [mode, setMode] = useState<"idle" | "set" | "change" | "disable">("idle");
  const [cur, setCur] = useState("");
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [err, setErr] = useState("");

  function reset() {
    setMode("idle");
    setCur("");
    setP1("");
    setP2("");
    setErr("");
  }
  async function submit() {
    setErr("");
    if (mode !== "set" && !(await verifyPin(cur))) return setErr("الرمز الحالي غير صحيح.");
    if (mode === "disable") {
      clearPin();
      toast.success("تم تعطيل الرمز السري");
      return reset();
    }
    if (!isValidPin(p1)) return setErr("الرمز يجب أن يكون من 4 إلى 8 أرقام.");
    if (p1 !== p2) return setErr("الرمزان غير متطابقين.");
    await setPin(p1);
    toast.success(mode === "set" ? "تم تفعيل الرمز السري" : "تم تغيير الرمز السري");
    reset();
  }
  const field = (label: string, v: string, set: (s: string) => void) => (
    <input
      dir="ltr"
      type="password"
      inputMode="numeric"
      autoComplete="off"
      maxLength={8}
      value={v}
      onChange={(e) => set(e.target.value.replace(/\D/g, ""))}
      aria-label={label}
      placeholder={label}
      className="w-full rounded-md border border-input bg-background px-3 py-2 text-center font-mono text-sm"
    />
  );

  return (
    <Card className="p-5" data-testid="pin-card">
      <div className="mb-3 flex items-center gap-2 font-bold">
        <Lock className="h-5 w-5 text-primary" />
        الرمز السري (PIN)
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        {enabled
          ? "الرمز مفعّل: يُطلب عند فتح البرنامج وعند الضغط على زر القفل."
          : "فعّل رمزاً من 4 إلى 8 أرقام لحماية البرنامج. هذا قفل للشاشة على هذا الجهاز وليس تشفيراً للبيانات."}
      </p>
      {mode === "idle" ? (
        <div className="flex flex-wrap gap-2">
          {!enabled ? (
            <Btn onClick={() => setMode("set")}>تفعيل الرمز السري</Btn>
          ) : (
            <>
              <Btn variant="outline" onClick={() => setMode("change")}>
                تغيير الرمز
              </Btn>
              <Btn variant="outline" onClick={() => setMode("disable")}>
                تعطيل الرمز
              </Btn>
              <Btn variant="navy" onClick={() => void lockApp()}>
                <Lock className="h-4 w-4" /> قفل الآن
              </Btn>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {mode !== "set" && field("الرمز الحالي", cur, setCur)}
          {mode !== "disable" && (
            <>
              {field("الرمز الجديد (4–8 أرقام)", p1, setP1)}
              {field("تأكيد الرمز الجديد", p2, setP2)}
            </>
          )}
          {err && (
            <p role="alert" className="text-sm text-destructive">
              {err}
            </p>
          )}
          <div className="flex gap-2">
            <Btn onClick={() => void submit()}>{mode === "disable" ? "تعطيل" : "حفظ"}</Btn>
            <Btn variant="outline" onClick={reset}>
              إلغاء
            </Btn>
          </div>
        </div>
      )}
    </Card>
  );
}
