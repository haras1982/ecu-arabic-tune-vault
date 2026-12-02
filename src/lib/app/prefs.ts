// Per-device app preferences: workshop name + security PIN lock.
// Stored in localStorage under their own keys (never mixed with ECU data).
// NOTE: the PIN is an on-device screen lock, not encryption of the stored data.
import { useSyncExternalStore } from "react";

export const WORKSHOP_NAME_KEY = "ecu_lab_workshop_name_v1";
export const PIN_KEY = "ecu_lab_pin_v1";
export const DEFAULT_WORKSHOP_NAME = "ECU Master Lab";
export const MAX_WORKSHOP_NAME = 40;
const PBKDF2_ITERATIONS = 150_000;

const listeners = new Set<() => void>();
function emit() {
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === WORKSHOP_NAME_KEY || e.key === PIN_KEY) l();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

function read(key: string): string | null {
  try {
    return typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

/* ---------------- workshop name ---------------- */

export function getWorkshopName(): string {
  return read(WORKSHOP_NAME_KEY)?.trim() || DEFAULT_WORKSHOP_NAME;
}
/** Empty input resets to the default name. */
export function setWorkshopName(name: string) {
  const v = name.trim().slice(0, MAX_WORKSHOP_NAME);
  write(WORKSHOP_NAME_KEY, v || null);
  emit();
}
export function useWorkshopName(): string {
  return useSyncExternalStore(subscribe, getWorkshopName, () => DEFAULT_WORKSHOP_NAME);
}

/* ---------------- PIN ---------------- */

interface PinRecord {
  v: 1;
  salt: string;
  hash: string;
  iter: number;
}

const hex = (b: ArrayBuffer | Uint8Array) =>
  Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");

async function derive(pin: string, saltHex: string, iter: number): Promise<string> {
  const salt = Uint8Array.from(saltHex.match(/../g) ?? [], (h) => parseInt(h, 16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: iter },
    key,
    256,
  );
  return hex(bits);
}

export const isValidPin = (pin: string) => /^\d{4,8}$/.test(pin);

function readPin(): PinRecord | null {
  try {
    const raw = read(PIN_KEY);
    if (!raw) return null;
    const r = JSON.parse(raw) as Partial<PinRecord>;
    return r.v === 1 && r.salt && r.hash && r.iter ? (r as PinRecord) : null;
  } catch {
    return null;
  }
}

export const hasPin = () => readPin() !== null;
export function usePinEnabled(): boolean {
  return useSyncExternalStore(subscribe, hasPin, () => false);
}

export async function setPin(pin: string): Promise<void> {
  if (!isValidPin(pin)) throw new Error("invalid_pin");
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const rec: PinRecord = {
    v: 1,
    salt,
    hash: await derive(pin, salt, PBKDF2_ITERATIONS),
    iter: PBKDF2_ITERATIONS,
  };
  write(PIN_KEY, JSON.stringify(rec));
  emit();
}

export async function verifyPin(pin: string): Promise<boolean> {
  const rec = readPin();
  if (!rec) return true;
  if (!isValidPin(pin)) return false;
  return (await derive(pin, rec.salt, rec.iter)) === rec.hash;
}

export function clearPin() {
  write(PIN_KEY, null);
  locked = false;
  emit();
}

/* ---------------- lock state (in memory: every app open starts locked) ---------------- */

let locked = typeof window !== "undefined" ? hasPin() : false;

export const isLocked = () => locked;
export function useAppLocked(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => locked && hasPin(),
    () => false,
  );
}

/** Locks the app. Returns false when no PIN is set (nothing to ask for). */
export function lockApp(): boolean {
  if (!hasPin()) return false;
  locked = true;
  emit();
  return true;
}

export async function unlockApp(pin: string): Promise<boolean> {
  if (!(await verifyPin(pin))) return false;
  locked = false;
  emit();
  return true;
}

/** Test helper. */
export function __resetPrefsForTests() {
  locked = hasPin();
  emit();
}
