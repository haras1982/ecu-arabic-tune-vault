// PWA install support. The beforeinstallprompt event fires once, early, so it is captured
// at module load (this module is imported by the root route) and reused by the Settings button.
import { useSyncExternalStore } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    deferred = null;
    emit();
  });
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

export type InstallResult = "accepted" | "dismissed" | "manual";

/** Opens the native install prompt when available; otherwise tells the UI to show manual steps. */
export async function promptInstall(): Promise<InstallResult> {
  if (!deferred) return "manual";
  const ev = deferred;
  await ev.prompt();
  const { outcome } = await ev.userChoice;
  deferred = null;
  emit();
  return outcome;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}
export function useInstallState(): { canPrompt: boolean; installed: boolean } {
  const canPrompt = useSyncExternalStore(
    subscribe,
    () => deferred !== null,
    () => false,
  );
  const inst = useSyncExternalStore(
    subscribe,
    () => installed || isStandalone(),
    () => false,
  );
  return { canPrompt, installed: inst };
}
