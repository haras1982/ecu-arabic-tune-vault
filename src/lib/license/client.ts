// Client-side licensing gate logic. Talks only to the PUBLIC licensing endpoints;
// no secrets live here. Pure functions + injectable fetch/storage so it is testable.

// Same-origin proxy (src/routes/api.license.$action.ts) forwards to the central backend
// server-side, so the browser makes no cross-origin request.
export const LICENSE_API_BASE = "/api/license";
export const DEVICE_ID_KEY = "ecu_lab_device_id_v1";
export const STATUS_CACHE_KEY = "ecu_lab_license_status_v1";
export const CHECK_TIMEOUT_MS = 3000;

export type LicenseStatus = "trial" | "active" | "expired" | "revoked";

export interface LicenseInfo {
  allowed: boolean;
  status: LicenseStatus;
  mode: "trial" | "licensed" | null;
  reason: "trial_expired" | "license_expired" | "license_revoked" | null;
  plan: "monthly" | "annual" | "lifetime" | null;
  expiresAt: string | null;
  trialEndsAt: string | null;
  contact: { phone: string; email: string };
}

export const DEFAULT_CONTACT = { phone: "0770184675", email: "mondolin18@gmail.com" };

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

function safeStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  // Fallback (insecure contexts): FNV-1a x2, good enough for an identifier.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    h1 = Math.imul(h1 ^ input.charCodeAt(i), 0x01000193);
    h2 = Math.imul(h2 ^ input.charCodeAt(i), 0x811c9dc5);
  }
  return ((h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0")).repeat(2);
}

/** Stable per-device ID `DEV-` + 16 hex chars; persisted in localStorage. */
export async function getDeviceId(storage: StorageLike | null = safeStorage()): Promise<string> {
  try {
    const existing = storage?.getItem(DEVICE_ID_KEY);
    if (existing && /^DEV-[0-9A-F]{16}$/.test(existing)) return existing;
  } catch {
    /* ignore */
  }
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const scr = typeof screen !== "undefined" ? screen : undefined;
  let tz = "";
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    /* ignore */
  }
  const seed = [nav?.userAgent ?? "", scr ? `${scr.width}x${scr.height}x${scr.colorDepth}` : "", tz].join("|");
  const id = `DEV-${(await sha256Hex(seed)).slice(0, 16).toUpperCase()}`;
  try {
    storage?.setItem(DEVICE_ID_KEY, id);
  } catch {
    /* ignore */
  }
  return id;
}

export function readCachedStatus(storage: StorageLike | null = safeStorage()): LicenseInfo | null {
  try {
    const raw = storage?.getItem(STATUS_CACHE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<LicenseInfo>;
    if (typeof v.allowed !== "boolean" || typeof v.status !== "string") return null;
    return { contact: DEFAULT_CONTACT, mode: "trial", reason: null, plan: null, expiresAt: null, trialEndsAt: null, ...v } as LicenseInfo;
  } catch {
    return null;
  }
}

export function writeCachedStatus(info: LicenseInfo, storage: StorageLike | null = safeStorage()): void {
  try {
    storage?.setItem(STATUS_CACHE_KEY, JSON.stringify(info));
  } catch {
    /* ignore */
  }
}

/** Offline decision: trust last known status, but not past its known deadline. */
export function evaluateCached(info: LicenseInfo, now: number = Date.now()): boolean {
  if (!info.allowed) return false;
  const deadline = info.status === "active" ? info.expiresAt : info.trialEndsAt;
  if (deadline) {
    const t = Date.parse(deadline);
    if (Number.isFinite(t) && now >= t) return false;
  }
  return true;
}

async function postJson(path: string, body: unknown, fetchImpl: typeof fetch, timeoutMs: number) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${LICENSE_API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

export type CheckResult =
  | { source: "server"; info: LicenseInfo }
  | { source: "cache"; info: LicenseInfo; allowed: boolean }
  | { source: "offline-open"; allowed: true };

/** Check status on the server (3 s timeout); fall back to last known status when offline. */
export async function checkLicense(
  deviceId: string,
  opts: { fetchImpl?: typeof fetch; storage?: StorageLike | null; now?: number } = {},
): Promise<CheckResult> {
  const storage = opts.storage === undefined ? safeStorage() : opts.storage;
  try {
    const data = (await postJson("/check", { deviceId }, opts.fetchImpl ?? fetch, CHECK_TIMEOUT_MS)) as Partial<LicenseInfo>;
    if (typeof data?.allowed !== "boolean" || typeof data.status !== "string") throw new Error("bad response");
    const info: LicenseInfo = {
      allowed: data.allowed,
      status: data.status,
      mode: data.mode ?? null,
      reason: data.reason ?? null,
      plan: data.plan ?? null,
      expiresAt: data.expiresAt ?? null,
      trialEndsAt: data.trialEndsAt ?? null,
      contact: data.contact ?? DEFAULT_CONTACT,
    };
    writeCachedStatus(info, storage);
    return { source: "server", info };
  } catch {
    const cached = readCachedStatus(storage);
    if (cached) return { source: "cache", info: cached, allowed: evaluateCached(cached, opts.now) };
    // Never seen the server and it's unreachable: don't block the workshop.
    return { source: "offline-open", allowed: true };
  }
}

export type ActivateResult = { ok: true; expiresAt: string | null } | { ok: false; error: string };

export async function activateLicense(
  deviceId: string,
  licenseKey: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<ActivateResult> {
  try {
    const data = (await postJson(
      "/activate",
      { deviceId, licenseKey: licenseKey.trim() },
      opts.fetchImpl ?? fetch,
      opts.timeoutMs ?? 10000,
    )) as { ok?: boolean; expiresAt?: string | null; error?: string };
    if (data?.ok) return { ok: true, expiresAt: data.expiresAt ?? null };
    return { ok: false, error: data?.error || "كود التفعيل غير صالح أو مستخدم بالفعل." };
  } catch {
    return { ok: false, error: "تعذّر الاتصال بخادم التفعيل. تحقق من الإنترنت ثم حاول مجدداً." };
  }
}

export function lockReason(info: LicenseInfo | null): string {
  if (info?.reason === "license_revoked" || info?.status === "revoked") return "تم إلغاء الترخيص لهذا الجهاز";
  if (info?.reason === "license_expired") return "انتهى اشتراك الترخيص";
  return "انتهت الفترة التجريبية (72 ساعة)";
}
