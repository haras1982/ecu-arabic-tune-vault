/**
 * Storage layer. Metadata persists to localStorage; binary bytes are kept in an
 * in-memory blob store for this session. Replace this module (same interface)
 * with a SQLite/Electron backend later without touching UI code.
 */
import type { EcuType, ProcessingLog, SoftwareRecord } from "./ecuTypes";

export interface EcuDatabase {
  ecuTypes: EcuType[];
  software: SoftwareRecord[];
  logs: ProcessingLog[];
}

export interface EcuStorageService {
  load(): EcuDatabase;
  save(db: EcuDatabase): void;
  putBlob(key: string, data: Uint8Array): void;
  getBlob(key: string): Uint8Array | undefined;
  hasBlob(key: string): boolean;
  deleteBlob(key: string): void;
}

const KEY = "ecu-master-lab-db-v1";
const KB = 1024;
const blobs = new Map<string, Uint8Array>();

// Stable sample timestamps prevent SSR/client hydration differences.
const ago = (h: number) => new Date(Date.UTC(2026, 10, 17, 0) - h * 3600_000).toISOString();

export function ensureSupportedTypes(db: EcuDatabase): EcuDatabase {
  if (db.ecuTypes.some((e) => e.code.toUpperCase() === "EDC16C39")) return db;
  return { ...db, ecuTypes: [...db.ecuTypes, { id: "ecu-edc16c39", code: "EDC16C39", manufacturer: "Bosch", mcu: "MPC563 / MPC564", expectedSizeBytes: 1024 * KB, notes: "الحجم يختلف حسب طريقة القراءة والإصدار؛ لا يتوفر مدقق Checksum موثّق." }] };
}

export function seedDatabase(): EcuDatabase {
  const ecuTypes: EcuType[] = [
    { id: "ecu-1", code: "EDC17C57", manufacturer: "Bosch", mcu: "TriCore TC1793 / TC1797", expectedSizeBytes: 4096 * KB, notes: "VAG 2.0 TDI CR — قراءة عبر Bench/Boot." },
    { id: "ecu-2", code: "MED17.5.25", manufacturer: "Bosch", mcu: "TriCore TC1767", expectedSizeBytes: 2048 * KB, notes: "VAG 1.4/1.8 TSI." },
    { id: "ecu-3", code: "SID807EVO", manufacturer: "Continental", mcu: "Freescale MPC5644", expectedSizeBytes: 4096 * KB, notes: "PSA / Ford 2.0 HDi." },
    { id: "ecu-4", code: "DCM6.2A", manufacturer: "Delphi", mcu: "TriCore TC1797", expectedSizeBytes: 4096 * KB, notes: "Renault / Nissan 1.5 dCi." },
    { id: "ecu-5", code: "MD1CS003", manufacturer: "Bosch", mcu: "Infineon Aurix TC277", expectedSizeBytes: 4096 * KB, notes: "يتطلب فتح TPROT." },
  ];
  const meta = (name: string, size: number, sha: string, h: number) => ({ fileName: name, sizeBytes: size, sha256: sha, uploadedAt: ago(h), hasData: false });
  const software: SoftwareRecord[] = [
    { id: "sw-1", softwareNumber: "1037542891", ecuTypeId: "ecu-1", original: { ...meta("EDC17C57_1037542891_ORI.bin", 4096 * KB, "9f2c1b7a4e5d8c3f0a6b1e2d7c9f4a8b3e5d1c0f7a2b6e9d4c8f1a3b5e7d9c2f", 120), immutable: true }, modified: { ...meta("EDC17C57_1037542891_ST1.bin", 4096 * KB, "1a7e3c9b5d2f8e4a6c0b7d1e9f3a5c8b2d4e6f0a1c3e5b7d9f2a4c6e8b0d1f3a", 118), tag: "Stage 1" }, notes: "Golf 7 2.0 TDI 150hp — +35hp / +70Nm", createdAt: ago(120) },
    { id: "sw-2", softwareNumber: "1037553112", ecuTypeId: "ecu-1", original: { ...meta("EDC17C57_1037553112_ORI.bin", 4096 * KB, "3c8e1f5a7b2d9c4e6a0f1b3d5e7c9a2f4b6d8e0c1a3f5b7d9e2c4a6f8b0d1e3c", 96), immutable: true }, modified: { ...meta("EDC17C57_1037553112_DPF_EGR.bin", 4096 * KB, "7d2a9f4c1e6b3d8a5f0c2e7b9d4a1f6c3e8b5d0a2f7c4e9b1d6a3f8c5e0b2d7a", 95), tag: "DPF + EGR Off" }, notes: "Passat B8 2.0 TDI", createdAt: ago(96) },
    { id: "sw-3", softwareNumber: "1037394520", ecuTypeId: "ecu-2", original: { ...meta("MED17525_1037394520.bin", 2048 * KB, "5b0e3a8d1f6c4b9e2a7d0f3c5e8b1a4d6f9c2e5b8a1d3f6c9e2b5a8d0f3c6e9b", 72), immutable: true }, modified: null, notes: "Octavia 1.4 TSI — بانتظار ملف التعديل", createdAt: ago(72) },
    { id: "sw-4", softwareNumber: "10SW012458", ecuTypeId: "ecu-3", original: { ...meta("SID807EVO_10SW012458.bin", 4096 * KB, "e4b7a1d8c5f2e9b6a3d0c7f4e1b8a5d2c9f6e3b0a7d4c1f8e5b2a9d6c3f0e7b4", 48), immutable: true }, modified: { ...meta("SID807EVO_10SW012458_ADB.bin", 4096 * KB, "c1f8e5b2a9d6c3f0e7b4a1d8c5f2e9b6a3d0c7f4e1b8a5d2c9f6e3b0a7d4c1f8", 47), tag: "AdBlue Off" }, notes: "Peugeot 308 2.0 BlueHDi", createdAt: ago(48) },
    { id: "sw-5", softwareNumber: "28412345", ecuTypeId: "ecu-4", original: { ...meta("DCM62A_28412345.bin", 4096 * KB, "a9d6c3f0e7b4a1d8c5f2e9b6a3d0c7f4e1b8a5d2c9f6e3b0a7d4c1f8e5b2a9d6", 30), immutable: true }, modified: { ...meta("DCM62A_28412345_ST1.bin", 4096 * KB, "f6e3b0a7d4c1f8e5b2a9d6c3f0e7b4a1d8c5f2e9b6a3d0c7f4e1b8a5d2c9f6e3", 29), tag: "Stage 1" }, notes: "Megane 1.5 dCi", createdAt: ago(30) },
  ];
  const logs: ProcessingLog[] = [
    { id: "log-1", fileName: "golf7_read.bin", sizeBytes: 4096 * KB, softwareNumber: "1037542891", ecuCode: "EDC17C57", result: "success", reason: "تطابق كامل (عينة — الملف الناتج غير محفوظ في هذه الجلسة)", createdAt: ago(20), outputFileName: "golf7_read_Stage1.bin", outputBlobKey: null },
    { id: "log-2", fileName: "a4_b9_full.bin", sizeBytes: 4096 * KB, softwareNumber: "1037601188", ecuCode: "EDC17C57", result: "not_found", reason: "رقم السوفت وير غير مسجل", createdAt: ago(14), outputFileName: null, outputBlobKey: null },
    { id: "log-3", fileName: "308_partial.bin", sizeBytes: 2048 * KB, softwareNumber: "10SW012458", ecuCode: "SID807EVO", result: "incompatible", reason: "حجم الملف لا يطابق السجل (2048 KB بدلاً من 4096 KB)", createdAt: ago(8), outputFileName: null, outputBlobKey: null },
    { id: "log-4", fileName: "unknown_dump.bin", sizeBytes: 512 * KB, softwareNumber: null, ecuCode: null, result: "unrecognized", reason: "لم يتم العثور على رقم سوفت وير داخل الملف", createdAt: ago(3), outputFileName: null, outputBlobKey: null },
  ];
  return ensureSupportedTypes({ ecuTypes, software, logs });
}

export const ecuStorageService: EcuStorageService = {
  load() {
    if (typeof window === "undefined") return seedDatabase();
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const db = JSON.parse(raw) as EcuDatabase;
        // blobs are session-only: mark data availability accordingly
        db.software.forEach((s) => {
          if (s.original) s.original.hasData = blobs.has(`${s.id}:original`);
          if (s.modified) s.modified.hasData = blobs.has(`${s.id}:modified`);
        });
        // Keep output keys and all historical records, even when bytes are unavailable.
        return ensureSupportedTypes(db);
      }
    } catch (error) { throw new Error("تعذر قراءة البيانات المحفوظة؛ لم يتم حذفها أو استبدالها. " + String(error)); }
    return seedDatabase();
  },
  save(db) {
    if (typeof window === "undefined") return;
    localStorage.setItem(KEY, JSON.stringify(db));
  },
  putBlob: (k, d) => {
    if (k.endsWith(":original") && blobs.has(k)) throw new Error("الملف الأصلي محفوظ للقراءة فقط");
    blobs.set(k, new Uint8Array(d));
  },
  getBlob: (k) => { const data = blobs.get(k); return data ? new Uint8Array(data) : undefined; },
  hasBlob: (k) => blobs.has(k),
  deleteBlob: (k) => void blobs.delete(k),
};
