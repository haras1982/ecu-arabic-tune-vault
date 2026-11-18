import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { ecuStorageService as svc, seedDatabase, type EcuDatabase } from "@/services/ecuStorageService";
import type { EcuType, ProcessingLog, ProcessingProfile, SoftwareRecord } from "@/services/ecuTypes";
import { toast } from "sonner";

const uid = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

interface Ctx extends EcuDatabase {
  ready: boolean;
  /** true once persisted binaries were loaded from durable storage (IndexedDB). */
  blobsHydrated: boolean;
  saveEcu(e: Omit<EcuType, "id"> & { id?: string | undefined }): void;
  deleteEcu(id: string): void;
  saveSoftware(r: Omit<SoftwareRecord, "id" | "createdAt"> & { id?: string | undefined }, blobs?: { original?: Uint8Array | undefined; modified?: Uint8Array | undefined }): string;
  deleteSoftware(id: string): void;
  addLog(l: Omit<ProcessingLog, "id" | "createdAt">): void;
  saveProfile(p: Omit<ProcessingProfile, "id" | "createdAt" | "updatedAt"> & { id?: string | undefined }): string;
  deleteProfile(id: string): void;
  resetAll(): void;
}

const EcuCtx = createContext<Ctx | null>(null);

export function EcuProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<EcuDatabase>(() => seedDatabase());
  const [ready, setReady] = useState(false);
  const [blobsHydrated, setBlobsHydrated] = useState(false);
  useEffect(() => {
    svc.onPersistError((m) => toast.error(m));
    try { setDb(svc.load()); setReady(true); } catch (error) { toast.error(String(error)); return; }
    let cancelled = false;
    void svc.hydrate().then((ok) => {
      if (cancelled) return;
      setBlobsHydrated(ok);
      // Only refresh availability flags; metadata itself is untouched.
      setDb((d) => svc.withBlobAvailability(d));
    });
    return () => { cancelled = true; };
  }, []);
  const update = useCallback((fn: (d: EcuDatabase) => EcuDatabase) => {
    if (!ready) throw new Error("البيانات لم تُحمّل؛ الحفظ محظور لحماية البيانات الحالية.");
    setDb((d) => { const n = fn(d); svc.save(n); return n; });
  }, [ready]);

  const value: Ctx = {
    ...db, ready, blobsHydrated,
    saveEcu: (e) => update((d) => e.id
      ? { ...d, ecuTypes: d.ecuTypes.map((x) => (x.id === e.id ? { ...(e as EcuType) } : x)) }
      : { ...d, ecuTypes: [...d.ecuTypes, { ...e, id: uid("ecu") }] }),
    deleteEcu: (id) => update((d) => ({ ...d, ecuTypes: d.ecuTypes.filter((x) => x.id !== id) })),
    saveProfile: (p) => {
      const now = new Date().toISOString();
      const id = p.id ?? uid("prof");
      update((d) => {
        const existing = d.profiles.find((x) => x.id === id);
        const rec: ProcessingProfile = { ...p, id, createdAt: existing?.createdAt ?? now, updatedAt: now };
        return { ...d, profiles: existing ? d.profiles.map((x) => (x.id === id ? rec : x)) : [rec, ...d.profiles] };
      });
      return id;
    },
    deleteProfile: (id) => update((d) => ({ ...d, profiles: d.profiles.filter((x) => x.id !== id) })),
    saveSoftware: (r, blobs) => {
      if (!ready) throw new Error("البيانات لم تُحمّل بعد");
      const id = r.id ?? uid("sw");
      const existing = db.software.find((s) => s.id === id);
      // Immutable original: once stored, it cannot be replaced.
      let original = r.original;
      if (existing?.original) original = existing.original;
      else if (blobs?.original && original) { svc.putBlob(`${id}:original`, blobs.original); original = { ...original, hasData: true }; }
      let modified = r.modified;
      if (blobs?.modified && modified) { svc.putBlob(`${id}:modified`, blobs.modified); modified = { ...modified, hasData: true }; }
      if (!modified) svc.deleteBlob(`${id}:modified`);
      const rec: SoftwareRecord = { ...r, id, original, modified, createdAt: existing?.createdAt ?? new Date().toISOString() };
      update((d) => ({ ...d, software: existing ? d.software.map((s) => (s.id === id ? rec : s)) : [rec, ...d.software] }));
      return id;
    },
    deleteSoftware: (id) => { svc.deleteBlob(`${id}:original`); svc.deleteBlob(`${id}:modified`); update((d) => ({ ...d, software: d.software.filter((s) => s.id !== id) })); },
    addLog: (l) => update((d) => ({ ...d, logs: [{ ...l, id: uid("log"), createdAt: new Date().toISOString() }, ...d.logs] })),
    resetAll: () => { const s = seedDatabase(); svc.save(s); setDb(s); },
  };
  return <EcuCtx.Provider value={value}>{children}</EcuCtx.Provider>;
}

export function useEcu() {
  const c = useContext(EcuCtx);
  if (!c) throw new Error("useEcu outside provider");
  return c;
}

export { svc as storage };
