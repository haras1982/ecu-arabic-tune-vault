import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ActivationDialog, ActivationSuccessDialog } from "@/components/license/LicenseDialogs";
import {
  DEFAULT_CONTACT,
  activateLicense,
  checkLicense,
  getDeviceId,
  lockReason,
  type ActivateResult,
  type LicenseInfo,
} from "@/lib/license/client";

export type LicenseSource = "pending" | "server" | "cache" | "offline-open";

interface LicenseCtx {
  deviceId: string;
  info: LicenseInfo | null;
  source: LicenseSource;
  locked: boolean;
  /** True only for an active paid license (trial or unknown status is not licensed). */
  isLicensed: boolean;
  /** Returns true when allowed. Otherwise opens the activation dialog and returns false. */
  requireLicense: () => boolean;
  refresh: () => Promise<void>;
  activate: (key: string) => Promise<ActivateResult>;
}

const noop = async () => {};
const Ctx = createContext<LicenseCtx>({
  deviceId: "",
  info: null,
  source: "pending",
  locked: false,
  isLicensed: false,
  requireLicense: () => false,
  refresh: noop,
  activate: async () => ({ ok: false, error: "no_provider" }),
});

export const useLicense = () => useContext(Ctx);

/** Provides license state to the whole app and shows the lock screen when access is denied. */
export function LicenseGate({ children }: { children: ReactNode }) {
  const [deviceId, setDeviceId] = useState("");
  const [info, setInfo] = useState<LicenseInfo | null>(null);
  const [source, setSource] = useState<LicenseSource>("pending");
  const [locked, setLocked] = useState(false);
  const [showActivation, setShowActivation] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);

  const refresh = useCallback(async () => {
    const id = await getDeviceId();
    setDeviceId(id);
    const res = await checkLicense(id);
    if (res.source === "server") {
      setInfo(res.info);
      setLocked(!res.info.allowed);
    } else if (res.source === "cache") {
      setInfo(res.info);
      setLocked(!res.allowed);
    } else {
      setLocked(false);
    }
    setSource(res.source);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const activate = useCallback(
    async (key: string) => {
      const r = await activateLicense(deviceId || (await getDeviceId()), key);
      if (r.ok) {
        await refresh();
        setShowActivation(false);
        setShowSuccess(true);
      }
      return r;
    },
    [deviceId, refresh],
  );

  const isLicensed = info?.status === "active" && info.allowed;
  const requireLicense = useCallback(() => {
    if (isLicensed) return true;
    setShowActivation(true);
    return false;
  }, [isLicensed]);

  const value = useMemo(
    () => ({ deviceId, info, source, locked, isLicensed, requireLicense, refresh, activate }),
    [deviceId, info, source, locked, isLicensed, requireLicense, refresh, activate],
  );

  return (
    <Ctx.Provider value={value}>
      {locked ? <LockScreen /> : children}
      <ActivationDialog
        open={showActivation && !isLicensed}
        onClose={() => setShowActivation(false)}
        deviceId={deviceId}
        info={info}
        activate={activate}
      />
      <ActivationSuccessDialog
        open={showSuccess}
        onClose={() => setShowSuccess(false)}
        info={info}
      />
    </Ctx.Provider>
  );
}

function LockScreen() {
  const { deviceId, info, activate } = useLicense();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function onActivate() {
    if (!key.trim() || busy) return;
    setBusy(true);
    setError("");
    const r = await activate(key);
    if (r.ok) setKey("");
    else setError(r.error);
    setBusy(false);
  }

  const contact = info?.contact ?? DEFAULT_CONTACT;
  return (
    <div
      dir="rtl"
      className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground"
    >
      <div className="w-full max-w-md space-y-5 rounded-lg border border-border bg-card p-6 shadow-lg">
        <h1 className="text-xl font-bold">{lockReason(info)}</h1>
        <p className="text-sm text-muted-foreground">
          لمتابعة الاستخدام، أدخل كود التفعيل أو تواصل معنا للحصول على ترخيص.
        </p>
        <div>
          <div className="text-xs text-muted-foreground">معرّف الجهاز</div>
          <div
            dir="ltr"
            className="mt-1 select-all rounded-md bg-muted px-3 py-2 font-mono text-sm"
          >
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
          <div>
            الهاتف: <span dir="ltr">{contact.phone}</span>
          </div>
          <div>
            البريد: <span dir="ltr">{contact.email}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
