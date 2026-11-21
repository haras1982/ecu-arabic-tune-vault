import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import {
  ecuStorageService as svc,
  seedDatabase,
  type EcuDatabase,
} from "@/services/ecuStorageService";
import type {
  AuditEntry,
  EcuType,
  ProcessingLog,
  ProcessingProfile,
  ReferenceFile,
  SavedComparison,
  SoftwareRecord,
} from "@/services/ecuTypes";
import { contentSoftwareNumbers } from "@/services/ecuProcessingEngine";
import { toast } from "sonner";

const uid = (p: string) =>
  `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

interface Ctx extends EcuDatabase {
  ready: boolean;
  /** true once persisted binaries were loaded from durable storage (IndexedDB). */
  blobsHydrated: boolean;
  saveEcu(e: Omit<EcuType, "id"> & { id?: string | undefined }): void;
  deleteEcu(id: string): void;
  saveSoftware(
    r: Omit<SoftwareRecord, "id" | "createdAt"> & { id?: string | undefined },
    blobs?: { original?: Uint8Array | undefined; modified?: Uint8Array | undefined },
  ): string;
  deleteSoftware(id: string): void;
  addLog(l: Omit<ProcessingLog, "id" | "createdAt">): void;
  saveProfile(
    p: Omit<ProcessingProfile, "id" | "createdAt" | "updatedAt"> & { id?: string | undefined },
  ): string;
  deleteProfile(id: string): void;
  /** Append an audit entry (deduped against identical consecutive entries within 2s). */
  addAudit(a: Omit<AuditEntry, "id" | "at">): void;
  /** Attach a reference/similar/unknown file under a software record (never merged/auto-compatible). */
  addReferenceFile(
    softwareId: string,
    ref: Omit<ReferenceFile, "id" | "addedAt" | "hasData">,
    data: Uint8Array,
  ): string;
  /** Change a reference file's status/notes/source (not its bytes). */
  updateReferenceFile(
    softwareId: string,
    refId: string,
    patch: Partial<Pick<ReferenceFile, "status" | "notes" | "source">>,
  ): void;
  deleteReferenceFile(softwareId: string, refId: string): void;
  /** Persist a comparison summary (no raw file bytes). */
  saveComparison(c: Omit<SavedComparison, "id" | "createdAt">): string;
  deleteComparison(id: string): void;
  resetAll(): void;
}

const EcuCtx = createContext<Ctx | null>(null);

export function EcuProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<EcuDatabase>(() => seedDatabase());
  const [ready, setReady] = useState(false);
  const [blobsHydrated, setBlobsHydrated] = useState(false);
  useEffect(() => {
    svc.onPersistError((m) => toast.error(m));
    try {
      setDb(svc.load());
      setReady(true);
    } catch (error) {
      toast.error(String(error));
      return;
    }
    let cancelled = false;
    void svc.hydrate().then((ok) => {
      if (cancelled) return;
      setBlobsHydrated(ok);
      // Only refresh availability flags; metadata itself is untouched.
      setDb((d) => svc.withBlobAvailability(d));
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const update = useCallback(
    (fn: (d: EcuDatabase) => EcuDatabase) => {
      if (!ready) throw new Error("البيانات لم تُحمّل؛ الحفظ محظور لحماية البيانات الحالية.");
      setDb((d) => {
        const n = fn(d);
        svc.save(n);
        return n;
      });
    },
    [ready],
  );

  const value: Ctx = {
    ...db,
    ready,
    blobsHydrated,
    saveEcu: (e) =>
      update((d) =>
        e.id
          ? { ...d, ecuTypes: d.ecuTypes.map((x) => (x.id === e.id ? { ...(e as EcuType) } : x)) }
          : { ...d, ecuTypes: [...d.ecuTypes, { ...e, id: uid("ecu") }] },
      ),
    deleteEcu: (id) => update((d) => ({ ...d, ecuTypes: d.ecuTypes.filter((x) => x.id !== id) })),
    saveProfile: (p) => {
      const now = new Date().toISOString();
      const id = p.id ?? uid("prof");
      update((d) => {
        const existing = d.profiles.find((x) => x.id === id);
        const rec: ProcessingProfile = {
          ...p,
          id,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        return {
          ...d,
          profiles: existing
            ? d.profiles.map((x) => (x.id === id ? rec : x))
            : [rec, ...d.profiles],
        };
      });
      return id;
    },
    deleteProfile: (id) =>
      update((d) => ({ ...d, profiles: d.profiles.filter((x) => x.id !== id) })),
    saveSoftware: (r, blobs) => {
      if (!ready) throw new Error("البيانات لم تُحمّل بعد");
      const id = r.id ?? uid("sw");
      const existing = db.software.find((s) => s.id === id);
      // Immutable original: once stored, it cannot be replaced.
      let original = r.original;
      if (existing?.original) original = existing.original;
      else if (blobs?.original && original) {
        svc.putBlob(`${id}:original`, blobs.original);
        original = { ...original, hasData: true };
      }
      let modified = r.modified;
      if (blobs?.modified && modified) {
        svc.putBlob(`${id}:modified`, blobs.modified);
        modified = { ...modified, hasData: true };
      }
      if (!modified) svc.deleteBlob(`${id}:modified`);
      // Content identity of the reference original: software numbers read from its bytes (never its name).
      // Computed when the original's bytes arrive; kept from the stored record afterwards (originals are write-once).
      const storedOriginal = existing?.original ? svc.getBlob(`${id}:original`) : undefined;
      const contentNumbers = existing?.original
        ? (existing.contentSoftwareNumbers ??
          (storedOriginal ? contentSoftwareNumbers(storedOriginal) : r.contentSoftwareNumbers))
        : blobs?.original
          ? contentSoftwareNumbers(blobs.original)
          : r.contentSoftwareNumbers;
      const rec: SoftwareRecord = {
        ...r,
        ...(contentNumbers ? { contentSoftwareNumbers: contentNumbers } : {}),
        id,
        original,
        modified,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
      };
      update((d) => ({
        ...d,
        software: existing ? d.software.map((s) => (s.id === id ? rec : s)) : [rec, ...d.software],
      }));
      return id;
    },
    deleteSoftware: (id) => {
      svc.deleteBlob(`${id}:original`);
      svc.deleteBlob(`${id}:modified`);
      for (const r of db.software.find((s) => s.id === id)?.references ?? [])
        svc.deleteBlob(`${id}:ref:${r.id}`);
      update((d) => ({ ...d, software: d.software.filter((s) => s.id !== id) }));
    },
    addLog: (l) =>
      update((d) => ({
        ...d,
        logs: [{ ...l, id: uid("log"), createdAt: new Date().toISOString() }, ...d.logs],
      })),
    addAudit: (a) =>
      update((d) => {
        const at = new Date().toISOString();
        const last = d.audit[0];
        if (
          last &&
          last.action === a.action &&
          last.summary === a.summary &&
          Date.now() - new Date(last.at).getTime() < 2000
        )
          return d;
        return { ...d, audit: [{ ...a, id: uid("aud"), at }, ...d.audit].slice(0, 2000) };
      }),
    addReferenceFile: (softwareId, ref, data) => {
      if (!ready) throw new Error("البيانات لم تُحمّل بعد");
      const refId = uid("ref");
      svc.putBlob(`${softwareId}:ref:${refId}`, data);
      const prior = db.software.find((s) => s.id === softwareId)?.references ?? [];
      const version = prior.reduce((m, r) => Math.max(m, r.version ?? 0), 0) + 1;
      const full: ReferenceFile = {
        ...ref,
        version,
        id: refId,
        addedAt: new Date().toISOString(),
        hasData: true,
      };
      update((d) => ({
        ...d,
        software: d.software.map((s) =>
          s.id === softwareId ? { ...s, references: [...(s.references ?? []), full] } : s,
        ),
      }));
      return refId;
    },
    updateReferenceFile: (softwareId, refId, patch) =>
      update((d) => ({
        ...d,
        software: d.software.map((s) =>
          s.id === softwareId
            ? {
                ...s,
                references: (s.references ?? []).map((r) =>
                  r.id === refId ? { ...r, ...patch } : r,
                ),
              }
            : s,
        ),
      })),
    deleteReferenceFile: (softwareId, refId) => {
      svc.deleteBlob(`${softwareId}:ref:${refId}`);
      update((d) => ({
        ...d,
        software: d.software.map((s) =>
          s.id === softwareId
            ? { ...s, references: (s.references ?? []).filter((r) => r.id !== refId) }
            : s,
        ),
      }));
    },
    saveComparison: (c) => {
      const id = uid("cmp");
      const rec: SavedComparison = { ...c, id, createdAt: new Date().toISOString() };
      update((d) => ({ ...d, comparisons: [rec, ...d.comparisons].slice(0, 200) }));
      return id;
    },
    deleteComparison: (id) =>
      update((d) => ({ ...d, comparisons: d.comparisons.filter((x) => x.id !== id) })),
    resetAll: () => {
      const s = seedDatabase();
      svc.save(s);
      setDb(s);
    },
  };
  return <EcuCtx.Provider value={value}>{children}</EcuCtx.Provider>;
}

export function useEcu() {
  const c = useContext(EcuCtx);
  if (!c) throw new Error("useEcu outside provider");
  return c;
}

export { svc as storage };
