import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  DEFAULT_CONTACT,
  activateLicense,
  checkLicense,
  getDeviceId,
  lockReason,
  readCachedStatus,
  type LicenseInfo,
} from "@/lib/license/client";

type GateState = { locked: boolean; info: LicenseInfo | null };

export function LicenseGate({ children }: { children: ReactNode }) {
  const [deviceId, setDeviceId] = useState("");
  const [state, setState] = useState<GateState>({ locked: false, info: null });
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    const id = await getDeviceId();
    setDeviceId(id);
    const cached = readCachedStatus();
    const res = await checkLicense(id);
    if (res.source === "server") setState({ locked: !res.info.allowed, info: res.info });
    else if (res.source === "cache") setState({ locked: !res.allowed, info: res.info });
    else setState({ locked: false, info: cached });
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function onActivate() {
    if (!key.trim() || busy) return;
    setBusy(true);
    setError("");
    const r = await activateLicense(deviceId, key);
    if (r.ok) {
      setKey("");
      await refresh();
    } else {
      setError(r.error);
    }
    setBusy(false);
  }

  if (!state.locked) return <>{children}</>;

  const contact = state.info?.contact ?? DEFAULT_CONTACT;
  return (
    <div dir="rtl" className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
      <div className="w-full max-w-md space-y-5 rounded-lg border border-border bg-card p-6 shadow-lg">
        <h1 className="text-xl font-bold">{lockReason(state.info)}</h1>
        <p className="text-sm text-muted-foreground">
          لمتابعة الاستخدام، أدخل كود التفعيل أو تواصل معنا للحصول على ترخيص.
        </p>
        <div>
          <div className="text-xs text-muted-foreground">معرّف الجهاز</div>
          <div dir="ltr" className="mt-1 select-all rounded-md bg-muted px-3 py-2 font-mono text-sm">
            {deviceId || "…"}
          </div>
        </div>
        <div className="space-y-2">
          <input
            dir="ltr"
            value={key}
            onChange={(e) => setKey(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === "Enter" && void onActivate()}
            placeholder="ECU-XXXX-XXXX-XXXX-XXXX"
            aria-label="كود التفعيل"
            className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm"
          />
          <button
            onClick={() => void onActivate()}
            disabled={busy || !key.trim()}
            className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
          >
            {busy ? "جارٍ التفعيل…" : "تفعيل"}
          </button>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <div className="border-t border-border pt-4 text-sm">
          <div>الهاتف: <span dir="ltr">{contact.phone}</span></div>
          <div>البريد: <span dir="ltr">{contact.email}</span></div>
        </div>
      </div>
    </div>
  );
}
