import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Btn } from "@/components/ecu/ui";
import { promptInstall, useInstallState } from "@/lib/app/install";

/** "Install App" button: native prompt when the browser offers it, manual steps otherwise. */
export function InstallAppButton({ className }: { className?: string }) {
  const { installed } = useInstallState();
  const [manual, setManual] = useState(false);

  if (installed) {
    return <p className="text-sm text-muted-foreground">البرنامج مثبّت على هذا الجهاز.</p>;
  }
  async function onInstall() {
    const r = await promptInstall();
    if (r === "manual") setManual(true);
    else if (r === "accepted") toast.success("جارٍ تثبيت البرنامج");
  }
  return (
    <div className={className}>
      <Btn variant="navy" onClick={() => void onInstall()}>
        <Download className="h-4 w-4" />
        تثبيت البرنامج على هذا الجهاز (Install App)
      </Btn>
      {manual && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="install-manual">
          المتصفح لا يعرض نافذة التثبيت تلقائياً. في Chrome/Edge: القائمة ⋮ ← «تثبيت التطبيق» أو
          «إضافة إلى الشاشة الرئيسية». في Safari (iPhone/iPad): زر المشاركة ← «إضافة إلى الشاشة
          الرئيسية».
        </p>
      )}
    </div>
  );
}
