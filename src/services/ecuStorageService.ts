/**
 * Storage layer. Metadata persists to localStorage; binary bytes are kept in memory
 * and written through to IndexedDB so uploaded originals/modified files survive reloads.
 * Replace this module (same interface) with a SQLite/Electron backend later without touching UI code.
 */
import type {
  AuditEntry,
  SavedComparison,
  EcuType,
  ProcessingLog,
  ProcessingProfile,
  SoftwareRecord,
} from "./ecuTypes";

export interface EcuDatabase {
  ecuTypes: EcuType[];
  software: SoftwareRecord[];
  logs: ProcessingLog[];
  /** Added in a later version; older saved databases get an empty list (nothing else changes). */
  profiles: ProcessingProfile[];
  /** Audit trail; older saved databases get an empty list. */
  audit: AuditEntry[];
  /** Saved comparison results; older saved databases get an empty list. */
  comparisons: SavedComparison[];
}

export interface EcuStorageService {
  load(): EcuDatabase;
  save(db: EcuDatabase): void;
  putBlob(key: string, data: Uint8Array): void;
  getBlob(key: string): Uint8Array | undefined;
  hasBlob(key: string): boolean;
  deleteBlob(key: string): void;
  /** Loads persisted binaries into memory. Resolves to false when no durable store is available. */
  hydrate(): Promise<boolean>;
  /** Recomputes `hasData` flags from the blob store without touching any other field. */
  withBlobAvailability(db: EcuDatabase): EcuDatabase;
  /** Called when a durable write/delete fails (memory copy is still valid for this session). */
  onPersistError(cb: (message: string) => void): void;
  /** Read-only: the exact raw string stored in localStorage (null when nothing is stored). */
  readRawDatabase(): string | null;
  /** Read-only: every binary currently in IndexedDB and/or memory. Never writes or deletes. */
  exportAllBlobs(): Promise<ExportedBlob[]>;
}

export interface ExportedBlob {
  key: string;
  data: Uint8Array;
  /** Where the bytes were found. */
  source: "idb" | "memory" | "both";
  /** True when IndexedDB and memory both hold the key but with different bytes. */
  conflict: boolean;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const KEY = "ecu-master-lab-db-v1";
const KB = 1024;
const blobs = new Map<string, Uint8Array>();

// Stable sample timestamps prevent SSR/client hydration differences.

/* ---------- IndexedDB blob persistence ---------- */
const IDB_NAME = "ecu-master-lab-blobs";
const IDB_STORE = "blobs";
let persistErrorCb: (m: string) => void = (m) => console.error(m);
let idbPromise: Promise<IDBDatabase | null> | null = null;

function openIdb(): Promise<IDBDatabase | null> {
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE))
          req.result.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

function idbTx(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => void, what: string): void {
  void openIdb().then((idb) => {
    if (!idb) return;
    try {
      const tx = idb.transaction(IDB_STORE, mode);
      fn(tx.objectStore(IDB_STORE));
      tx.onerror = () =>
        persistErrorCb(
          `تعذر ${what} في التخزين الدائم: ${tx.error?.message ?? "خطأ غير معروف"} — الملف متاح في هذه الجلسة فقط.`,
        );
    } catch (e) {
      persistErrorCb(`تعذر ${what} في التخزين الدائم: ${(e as Error).message}`);
    }
  });
}

/* ---------- Seed / sample data ---------- */
// The original seed shipped illustrative records with invented SHA-256 values and no real binaries.
// They are kept in existing databases (never deleted) but flagged as samples so they are never shown as real results.
const LEGACY_SAMPLE_SOFTWARE: Record<string, string> = {
  "sw-1": "9f2c1b7a4e5d8c3f0a6b1e2d7c9f4a8b3e5d1c0f7a2b6e9d4c8f1a3b5e7d9c2f",
  "sw-2": "3c8e1f5a7b2d9c4e6a0f1b3d5e7c9a2f4b6d8e0c1a3f5b7d9e2c4a6f8b0d1e3c",
  "sw-3": "5b0e3a8d1f6c4b9e2a7d0f3c5e8b1a4d6f9c2e5b8a1d3f6c9e2b5a8d0f3c6e9b",
  "sw-4": "e4b7a1d8c5f2e9b6a3d0c7f4e1b8a5d2c9f6e3b0a7d4c1f8e5b2a9d6c3f0e7b4",
  "sw-5": "a9d6c3f0e7b4a1d8c5f2e9b6a3d0c7f4e1b8a5d2c9f6e3b0a7d4c1f8e5b2a9d6",
};
const LEGACY_SAMPLE_LOGS: Record<string, string> = {
  "log-1": "golf7_read.bin",
  "log-2": "a4_b9_full.bin",
  "log-3": "308_partial.bin",
  "log-4": "unknown_dump.bin",
};

/** Non-destructive: only adds `sample: true` to untouched legacy seed entries. */
export function flagLegacySamples(db: EcuDatabase): EcuDatabase {
  return {
    ...db,
    software: db.software.map((s) =>
      !s.sample &&
      LEGACY_SAMPLE_SOFTWARE[s.id] &&
      s.original?.sha256 === LEGACY_SAMPLE_SOFTWARE[s.id]
        ? { ...s, sample: true as const }
        : s,
    ),
    logs: db.logs.map((l) =>
      !l.sample && LEGACY_SAMPLE_LOGS[l.id] === l.fileName && !l.audit
        ? { ...l, sample: true as const }
        : l,
    ),
  };
}

export function ensureSupportedTypes(db: EcuDatabase): EcuDatabase {
  if (db.ecuTypes.some((e) => e.code.toUpperCase() === "EDC16C39")) return db;
  return {
    ...db,
    ecuTypes: [
      ...db.ecuTypes,
      {
        id: "ecu-edc16c39",
        code: "EDC16C39",
        manufacturer: "Bosch",
        mcu: "MPC563 / MPC564",
        expectedSizeBytes: 1024 * KB,
        notes: "الحجم يختلف حسب طريقة القراءة والإصدار؛ لا يتوفر مدقق Checksum موثّق.",
      },
    ],
  };
}

export function seedDatabase(): EcuDatabase {
  const ecuTypes: EcuType[] = [
    {
      id: "ecu-1",
      code: "EDC17C57",
      manufacturer: "Bosch",
      mcu: "TriCore TC1793 / TC1797",
      expectedSizeBytes: 4096 * KB,
      notes: "VAG 2.0 TDI CR — قراءة عبر Bench/Boot.",
    },
    {
      id: "ecu-2",
      code: "MED17.5.25",
      manufacturer: "Bosch",
      mcu: "TriCore TC1767",
      expectedSizeBytes: 2048 * KB,
      notes: "VAG 1.4/1.8 TSI.",
    },
    {
      id: "ecu-3",
      code: "SID807EVO",
      manufacturer: "Continental",
      mcu: "Freescale MPC5644",
      expectedSizeBytes: 4096 * KB,
      notes: "PSA / Ford 2.0 HDi.",
    },
    {
      id: "ecu-4",
      code: "DCM6.2A",
      manufacturer: "Delphi",
      mcu: "TriCore TC1797",
      expectedSizeBytes: 4096 * KB,
      notes: "Renault / Nissan 1.5 dCi.",
    },
    {
      id: "ecu-5",
      code: "MD1CS003",
      manufacturer: "Bosch",
      mcu: "Infineon Aurix TC277",
      expectedSizeBytes: 4096 * KB,
      notes: "يتطلب فتح TPROT.",
    },
  ];
  // No invented software records or operation logs: every record must come from a real uploaded file.
  const software: SoftwareRecord[] = [];
  const logs: ProcessingLog[] = [];
  return ensureSupportedTypes({
    ecuTypes,
    software,
    logs,
    profiles: [],
    audit: [],
    comparisons: [],
  });
}

export const ecuStorageService: EcuStorageService = {
  load() {
    if (typeof window === "undefined") return seedDatabase();
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Omit<
          EcuDatabase,
          "profiles" | "audit" | "comparisons"
        > & {
          profiles?: ProcessingProfile[];
          audit?: AuditEntry[];
          comparisons?: SavedComparison[];
        };
        const db: EcuDatabase = {
          ...parsed,
          profiles: parsed.profiles ?? [],
          audit: parsed.audit ?? [],
          comparisons: parsed.comparisons ?? [],
        };
        // Keep output keys and all historical records, even when bytes are unavailable.
        return ensureSupportedTypes(flagLegacySamples(ecuStorageService.withBlobAvailability(db)));
      }
    } catch (error) {
      throw new Error("تعذر قراءة البيانات المحفوظة؛ لم يتم حذفها أو استبدالها. " + String(error));
    }
    return seedDatabase();
  },
  save(db) {
    if (typeof window === "undefined") return;
    localStorage.setItem(KEY, JSON.stringify(db));
  },
  putBlob: (k, d) => {
    if (k.endsWith(":original") && blobs.has(k)) throw new Error("الملف الأصلي محفوظ للقراءة فقط");
    const copy = new Uint8Array(d);
    blobs.set(k, copy);
    idbTx(
      "readwrite",
      (store) => {
        if (k.endsWith(":original"))
          store.add(copy, k); // add() fails if key exists: originals are write-once on disk too
        else store.put(copy, k);
      },
      "حفظ الملف",
    );
  },
  getBlob: (k) => {
    const data = blobs.get(k);
    return data ? new Uint8Array(data) : undefined;
  },
  hasBlob: (k) => blobs.has(k),
  deleteBlob: (k) => {
    blobs.delete(k);
    idbTx("readwrite", (store) => store.delete(k), "حذف الملف");
  },
  async hydrate() {
    const idb = await openIdb();
    if (!idb) return false;
    return new Promise<boolean>((resolve) => {
      try {
        const tx = idb.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return;
          const key = String(cur.key);
          const value = cur.value as unknown;
          if (!blobs.has(key) && value instanceof Uint8Array) blobs.set(key, value);
          else if (!blobs.has(key) && value instanceof ArrayBuffer)
            blobs.set(key, new Uint8Array(value));
          cur.continue();
        };
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => {
          persistErrorCb("تعذر تحميل الملفات المحفوظة من التخزين الدائم.");
          resolve(false);
        };
      } catch {
        resolve(false);
      }
    });
  },
  withBlobAvailability(db) {
    return {
      ...db,
      software: db.software.map((s) => ({
        ...s,
        original: s.original ? { ...s.original, hasData: blobs.has(`${s.id}:original`) } : null,
        modified: s.modified ? { ...s.modified, hasData: blobs.has(`${s.id}:modified`) } : null,
        ...(s.references
          ? {
              references: s.references.map((r) => ({
                ...r,
                hasData: blobs.has(`${s.id}:ref:${r.id}`),
              })),
            }
          : {}),
      })),
    };
  },
  onPersistError(cb) {
    persistErrorCb = cb;
  },
  readRawDatabase() {
    if (typeof window === "undefined") return null;
    return localStorage.getItem(KEY);
  },
  async exportAllBlobs() {
    const fromIdb = new Map<string, Uint8Array>();
    const idb = await openIdb();
    if (idb) {
      await new Promise<void>((resolve, reject) => {
        const tx = idb.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return;
          const v = cur.value as unknown;
          if (v instanceof Uint8Array) fromIdb.set(String(cur.key), new Uint8Array(v));
          else if (v instanceof ArrayBuffer)
            fromIdb.set(String(cur.key), new Uint8Array(v.slice(0)));
          cur.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(new Error(tx.error?.message ?? "تعذر قراءة IndexedDB"));
      });
    }
    const keys = new Set<string>([...fromIdb.keys(), ...blobs.keys()]);
    const out: ExportedBlob[] = [];
    for (const key of [...keys].sort()) {
      const a = fromIdb.get(key);
      const b = blobs.get(key);
      if (a && b)
        out.push({ key, data: new Uint8Array(b), source: "both", conflict: !sameBytes(a, b) });
      else if (b) out.push({ key, data: new Uint8Array(b), source: "memory", conflict: false });
      else if (a) out.push({ key, data: a, source: "idb", conflict: false });
    }
    return out;
  },
};
