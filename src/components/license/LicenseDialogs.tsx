import { useState } from "react";
import { Copy, PartyPopper } from "lucide-react";
import { toast } from "sonner";
import { Btn } from "@/components/ecu/ui";
import { InstallAppButton } from "@/components/license/InstallAppButton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DEFAULT_CONTACT, type ActivateResult, type LicenseInfo } from "@/lib/license/client";

const PLAN_LABEL = { monthly: "شهري", annual: "سنوي", lifetime: "مدى الحياة" } as const;

/** Shown when a trial user tries to process/merge or download a BIN file. */
export function ActivationDialog({
  open,
  onClose,
  deviceId,
  info,
  activate,
}: {
  open: boolean;
  onClose: () => void;
  deviceId: string;
  info: LicenseInfo | null;
  activate: (key: string) => Promise<ActivateResult>;
}) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const contact = info?.contact ?? DEFAULT_CONTACT;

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
    if (r.ok) setKey("");
    else setError(r.error);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-w-md" data-testid="activation-dialog">
        <DialogHeader className="text-start">
          <DialogTitle>تفعيل الترخيص مطلوب</DialogTitle>
          <DialogDescription className="font-semibold text-foreground">
            الدمج وتحميل الملفات متاح فقط في النسخة المرخصة.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <div>
            <div className="text-xs text-muted-foreground">معرّف الجهاز</div>
            <div className="mt-1 flex items-center gap-2">
              <span
                dir="ltr"
                className="flex-1 select-all rounded-md bg-muted px-3 py-2 font-mono text-sm"
              >
                {deviceId || "…"}
              </span>
              <Btn variant="outline" onClick={() => void copyId()} disabled={!deviceId}>
                <Copy className="h-4 w-4" /> نسخ
              </Btn>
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
            <Btn
              onClick={() => void onActivate()}
              disabled={busy || !key.trim()}
              className="w-full"
            >
              {busy ? "جارٍ التفعيل…" : "تفعيل الآن"}
            </Btn>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="border-t border-border pt-3">
            <div className="text-xs text-muted-foreground">للحصول على ترخيص تواصل مع الإدارة</div>
            <div>
              الهاتف: <span dir="ltr">{contact.phone}</span>
            </div>
            <div>
              البريد: <span dir="ltr">{contact.email}</span>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Shown right after a successful activation, with the Install App button. */
export function ActivationSuccessDialog({
  open,
  onClose,
  info,
}: {
  open: boolean;
  onClose: () => void;
  info: LicenseInfo | null;
}) {
  const plan = info?.plan ? PLAN_LABEL[info.plan] : null;
  const exp =
    info?.expiresAt && info.plan !== "lifetime"
      ? new Date(info.expiresAt).toISOString().slice(0, 10) + " UTC"
      : null;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-w-md" data-testid="activation-success">
        <DialogHeader className="items-center text-center">
          <div className="grid h-12 w-12 place-items-center rounded-full bg-success/20 text-success">
            <PartyPopper className="h-6 w-6" />
          </div>
          <DialogTitle>تهانينا! تم تفعيل الترخيص بنجاح</DialogTitle>
          <DialogDescription>
            رُفعت القيود: يمكنك الآن دمج الملفات وتحميلها دون أي حظر.
            {plan && (
              <>
                <br />
                الخطة: {plan}
                {exp ? ` — ينتهي في ${exp}` : ""}
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-3">
          <InstallAppButton />
          <Btn variant="outline" onClick={onClose}>
            متابعة
          </Btn>
        </div>
      </DialogContent>
    </Dialog>
  );
}
