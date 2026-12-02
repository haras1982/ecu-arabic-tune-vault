import { useEffect, useRef, useState, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { unlockApp, useAppLocked, useWorkshopName } from "@/lib/app/prefs";

const MAX_TRIES = 5;
const COOLDOWN_MS = 30_000;

/**
 * Screen lock. When a PIN is set the app starts locked; children stay mounted (so page state
 * survives a manual lock) but are inert and hidden behind the lock screen.
 */
export function PinGate({ children }: { children: ReactNode }) {
  const locked = useAppLocked();
  const name = useWorkshopName();
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    if (locked) el.setAttribute("inert", "");
    else el.removeAttribute("inert");
  }, [locked]);

  useEffect(() => {
    if (locked) {
      setPin("");
      setError("");
      inputRef.current?.focus();
    }
  }, [locked]);

  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= until) {
        setUntil(0);
        setTries(0);
        setError("");
      }
    }, 500);
    return () => clearInterval(t);
  }, [until]);

  const waiting = until > 0 && now < until;
  async function submit() {
    if (busy || waiting || !pin) return;
    setBusy(true);
    const ok = await unlockApp(pin);
    setBusy(false);
    if (ok) {
      setPin("");
      setTries(0);
      return;
    }
    const n = tries + 1;
    setTries(n);
    setPin("");
    if (n >= MAX_TRIES) {
      setUntil(Date.now() + COOLDOWN_MS);
      setNow(Date.now());
      setError("محاولات كثيرة خاطئة. انتظر 30 ثانية ثم حاول مجدداً.");
    } else {
      setError("الرمز السري غير صحيح.");
    }
  }

  return (
    <>
      <div
        ref={contentRef}
        aria-hidden={locked || undefined}
        style={locked ? { visibility: "hidden" } : undefined}
      >
        {children}
      </div>
      {locked && (
        <div
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="البرنامج مقفل"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-background px-4 text-foreground"
        >
          <div className="w-full max-w-sm space-y-4 rounded-lg border border-border bg-card p-6 text-center shadow-lg">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-primary/15 text-primary">
              <Lock className="h-6 w-6" />
            </div>
            <h1 className="text-lg font-bold">{name}</h1>
            <p className="text-sm text-muted-foreground">
              البرنامج مقفل. أدخل الرمز السري للمتابعة.
            </p>
            <input
              ref={inputRef}
              dir="ltr"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              value={pin}
              disabled={waiting}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              onKeyDown={(e) => e.key === "Enter" && void submit()}
              aria-label="الرمز السري"
              placeholder="••••"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-center font-mono text-lg tracking-widest"
            />
            <button
              onClick={() => void submit()}
              disabled={busy || waiting || pin.length < 4}
              className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              فتح
            </button>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              نسيت الرمز؟ إعادة التعيين تتطلب مسح بيانات الموقع من إعدادات المتصفح، وهذا يحذف
              البيانات المحفوظة على هذا الجهاز — صدّر نسخة احتياطية قبل ذلك إن أمكن.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
