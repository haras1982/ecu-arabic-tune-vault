/**
 * Full local backup (Phase 0). Strictly read-only with respect to application data:
 * it never writes to localStorage/IndexedDB and never changes the processing engine.
 *
 * Archive layout (a standard ZIP, "stored" without compression so bytes are exact):
 *   manifest.json   – format/version, counts, per-file SHA-256 and size
 *   database.json   – the EXACT raw string held in localStorage (not re-serialised)
 *   blobs/NNNN.bin  – every binary (original / modified / reference / output)
 *   SHA256SUMS.txt  – "<sha256>  <path>" lines, checkable with `sha256sum -c`
 */
import { ecuStorageService, type ExportedBlob } from "./ecuStorageService";

export const BACKUP_FORMAT = "ecu-master-lab-backup";
export const BACKUP_VERSION = 1;

export interface BackupCounts {
  ecuTypes: number;
  software: number;
  logs: number;
  profiles: number;
  audit: number;
  comparisons: number;
}

export interface BackupFileEntry {
  key: string;
  path: string;
  sizeBytes: number;
  sha256: string;
  source: "idb" | "memory" | "both";
  conflict: boolean;
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: string;
  origin: string;
  storage: { localStorageKey: string; indexedDb: string; objectStore: string };
  database: {
    present: boolean;
    path: string;
    bytes: number;
    sha256: string | null;
    parsable: boolean;
    counts: BackupCounts | null;
  };
  files: BackupFileEntry[];
  totals: { files: number; bytes: number };
}

export interface BackupInput {
  createdAt: string;
  origin: string;
  dbRaw: string | null;
  blobs: ExportedBlob[];
}

/* ---------- SHA-256 / CRC-32 ---------- */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let crcTable: Uint32Array | null = null;
export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++)
    crc = (crcTable[(crc ^ (data[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/* ---------- Minimal ZIP (stored) writer / reader ---------- */
export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

export function zipStore(entries: ZipEntry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const crc = crc32(e.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x21, true); // fixed 1980-01-01 for deterministic output
    lv.setUint32(14, crc, true);
    lv.setUint32(18, e.data.length, true);
    lv.setUint32(22, e.data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    parts.push(local, e.data);

    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, e.data.length, true);
    cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cd.set(name, 46);
    central.push(cd);
    offset += local.length + e.data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, eocd];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of all) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export interface ZipReadResult {
  entries: Map<string, Uint8Array>;
  crcErrors: string[];
}

/** Throws on a structurally invalid archive; reports CRC mismatches in `crcErrors`. */
export function zipRead(bytes: Uint8Array): ZipReadResult {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("الملف ليس أرشيف ZIP صالحاً (لم يُعثر على نهاية الأرشيف).");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries = new Map<string, Uint8Array>();
  const crcErrors: string[] = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50)
      throw new Error("دليل الأرشيف تالف.");
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (method !== 0) throw new Error(`طريقة ضغط غير مدعومة للإدخال ${name}.`);
    if (lho + 30 > bytes.length || dv.getUint32(lho, true) !== 0x04034b50)
      throw new Error(`ترويسة الإدخال ${name} تالفة.`);
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    if (start + csize > bytes.length) throw new Error(`الإدخال ${name} مقطوع.`);
    if (entries.has(name)) throw new Error(`إدخال مكرر في الأرشيف: ${name}.`);
    const data = bytes.subarray(start, start + csize);
    if (crc32(data) !== crc) crcErrors.push(name);
    entries.set(name, data);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { entries, crcErrors };
}

/* ---------- Build ---------- */
function countsOf(raw: string): BackupCounts | null {
  try {
    const d = JSON.parse(raw) as Record<string, unknown>;
    const n = (k: string) => (Array.isArray(d[k]) ? (d[k] as unknown[]).length : 0);
    return {
      ecuTypes: n("ecuTypes"),
      software: n("software"),
      logs: n("logs"),
      profiles: n("profiles"),
      audit: n("audit"),
      comparisons: n("comparisons"),
    };
  } catch {
    return null;
  }
}

export async function buildBackup(
  input: BackupInput,
): Promise<{ bytes: Uint8Array; manifest: BackupManifest }> {
  const entries: ZipEntry[] = [];
  const sums: string[] = [];

  const dbBytes = input.dbRaw === null ? null : enc.encode(input.dbRaw);
  const dbSha = dbBytes ? await sha256Hex(dbBytes) : null;
  if (dbBytes) {
    entries.push({ name: "database.json", data: dbBytes });
    sums.push(`${dbSha}  database.json`);
  }

  const files: BackupFileEntry[] = [];
  const sorted = [...input.blobs].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  let totalBytes = 0;
  for (const [i, b] of sorted.entries()) {
    const path = `blobs/${String(i + 1).padStart(4, "0")}.bin`;
    const sha = await sha256Hex(b.data);
    files.push({
      key: b.key,
      path,
      sizeBytes: b.data.length,
      sha256: sha,
      source: b.source,
      conflict: b.conflict,
    });
    entries.push({ name: path, data: b.data });
    sums.push(`${sha}  ${path}`);
    totalBytes += b.data.length;
  }

  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: input.createdAt,
    origin: input.origin,
    storage: {
      localStorageKey: "ecu-master-lab-db-v1",
      indexedDb: "ecu-master-lab-blobs",
      objectStore: "blobs",
    },
    database: {
      present: dbBytes !== null,
      path: "database.json",
      bytes: dbBytes?.length ?? 0,
      sha256: dbSha,
      parsable: input.dbRaw !== null && countsOf(input.dbRaw) !== null,
      counts: input.dbRaw !== null ? countsOf(input.dbRaw) : null,
    },
    files,
    totals: { files: files.length, bytes: totalBytes },
  };
  entries.unshift({ name: "manifest.json", data: enc.encode(JSON.stringify(manifest, null, 2)) });
  entries.push({ name: "SHA256SUMS.txt", data: enc.encode(sums.join("\n") + "\n") });
  return { bytes: zipStore(entries), manifest };
}

/* ---------- Verify ---------- */
export interface BackupVerification {
  ok: boolean;
  errors: string[];
  warnings: string[];
  manifest: BackupManifest | null;
  counts: BackupCounts | null;
  files: { total: number; verified: number; bytes: number };
  /** Metadata ↔ binaries cross-check (informational; never changes data). */
  crossCheck: {
    expectedFromMetadata: number;
    present: number;
    missing: string[];
    shaDiffersFromMetadata: string[];
    unreferenced: string[];
  };
}

interface MetaFile {
  key: string;
  sha256?: string | undefined;
}

function expectedFiles(dbRaw: string): MetaFile[] {
  const d = JSON.parse(dbRaw) as {
    software?: Array<{
      id: string;
      original?: { sha256?: string } | null;
      modified?: { sha256?: string } | null;
      references?: Array<{ id: string; sha256?: string }>;
    }>;
    logs?: Array<{ outputBlobKey?: string }>;
  };
  const out: MetaFile[] = [];
  for (const s of d.software ?? []) {
    if (s.original) out.push({ key: `${s.id}:original`, sha256: s.original.sha256 });
    if (s.modified) out.push({ key: `${s.id}:modified`, sha256: s.modified.sha256 });
    for (const r of s.references ?? []) out.push({ key: `${s.id}:ref:${r.id}`, sha256: r.sha256 });
  }
  for (const l of d.logs ?? []) if (l.outputBlobKey) out.push({ key: l.outputBlobKey });
  return out;
}

export async function verifyBackup(bytes: Uint8Array): Promise<BackupVerification> {
  const result: BackupVerification = {
    ok: false,
    errors: [],
    warnings: [],
    manifest: null,
    counts: null,
    files: { total: 0, verified: 0, bytes: 0 },
    crossCheck: {
      expectedFromMetadata: 0,
      present: 0,
      missing: [],
      shaDiffersFromMetadata: [],
      unreferenced: [],
    },
  };
  let zip: ZipReadResult;
  try {
    zip = zipRead(bytes);
  } catch (e) {
    result.errors.push((e as Error).message);
    return result;
  }
  for (const n of zip.crcErrors) result.errors.push(`فشل فحص CRC للإدخال ${n}.`);

  const mBytes = zip.entries.get("manifest.json");
  if (!mBytes) {
    result.errors.push("manifest.json غير موجود.");
    return result;
  }
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(dec.decode(mBytes)) as BackupManifest;
  } catch {
    result.errors.push("manifest.json غير قابل للقراءة.");
    return result;
  }
  result.manifest = manifest;
  if (manifest.format !== BACKUP_FORMAT) result.errors.push("صيغة النسخة الاحتياطية غير معروفة.");
  if (manifest.version !== BACKUP_VERSION)
    result.errors.push(`إصدار النسخة غير مدعوم: ${manifest.version}.`);

  // database.json
  let dbRaw: string | null = null;
  const dbBytes = zip.entries.get("database.json");
  if (manifest.database.present) {
    if (!dbBytes) result.errors.push("database.json مذكور في الفهرس لكنه غير موجود.");
    else {
      if ((await sha256Hex(dbBytes)) !== manifest.database.sha256)
        result.errors.push("بصمة database.json لا تطابق الفهرس.");
      try {
        dbRaw = dec.decode(dbBytes);
        result.counts = countsOf(dbRaw);
        if (!result.counts) result.errors.push("database.json ليس JSON صالحاً.");
      } catch {
        result.errors.push("database.json ليس نصاً UTF-8 صالحاً.");
      }
    }
  } else {
    result.warnings.push("لا توجد بيانات في localStorage وقت التصدير.");
  }

  // blobs
  result.files.total = manifest.files.length;
  const present = new Set<string>();
  const shaByKey = new Map<string, string>();
  for (const f of manifest.files) {
    const data = zip.entries.get(f.path);
    if (!data) {
      result.errors.push(`الملف ${f.key} غير موجود في الأرشيف (${f.path}).`);
      continue;
    }
    if (data.length !== f.sizeBytes) {
      result.errors.push(`حجم ${f.key} لا يطابق الفهرس.`);
      continue;
    }
    const sha = await sha256Hex(data);
    if (sha !== f.sha256) {
      result.errors.push(`بصمة SHA-256 للملف ${f.key} لا تطابق الفهرس.`);
      continue;
    }
    result.files.verified += 1;
    result.files.bytes += data.length;
    present.add(f.key);
    shaByKey.set(f.key, sha);
    if (f.conflict)
      result.warnings.push(`الملف ${f.key}: اختلاف بين IndexedDB والذاكرة وقت التصدير.`);
  }

  // cross-check metadata against binaries
  if (dbRaw && result.counts) {
    try {
      const expected = expectedFiles(dbRaw);
      const expectedKeys = new Set(expected.map((e) => e.key));
      result.crossCheck.expectedFromMetadata = expected.length;
      for (const e of expected) {
        if (!present.has(e.key)) result.crossCheck.missing.push(e.key);
        else {
          result.crossCheck.present += 1;
          if (e.sha256 && shaByKey.get(e.key) !== e.sha256)
            result.crossCheck.shaDiffersFromMetadata.push(e.key);
        }
      }
      for (const k of present) if (!expectedKeys.has(k)) result.crossCheck.unreferenced.push(k);
      if (result.crossCheck.missing.length)
        result.warnings.push(
          `${result.crossCheck.missing.length} ملف مذكور في السجلات لكن بياناته غير موجودة في المتصفح (لا يُعدّ فشلاً في النسخة).`,
        );
      if (result.crossCheck.shaDiffersFromMetadata.length)
        result.warnings.push(
          `${result.crossCheck.shaDiffersFromMetadata.length} ملف بصمته تختلف عن بصمة السجل.`,
        );
      if (result.crossCheck.unreferenced.length)
        result.warnings.push(
          `${result.crossCheck.unreferenced.length} ملف في IndexedDB غير مرتبط بأي سجل (محفوظ في النسخة).`,
        );
    } catch {
      result.warnings.push("تعذر مطابقة السجلات مع الملفات.");
    }
  }

  result.ok = result.errors.length === 0;
  return result;
}

/* ---------- Browser glue (read-only) ---------- */
export async function createBackupFromBrowser(
  now: Date = new Date(),
): Promise<{ bytes: Uint8Array; manifest: BackupManifest; fileName: string }> {
  const [blobs] = await Promise.all([ecuStorageService.exportAllBlobs()]);
  const dbRaw = ecuStorageService.readRawDatabase();
  const { bytes, manifest } = await buildBackup({
    createdAt: now.toISOString(),
    origin: typeof location !== "undefined" ? location.origin : "unknown",
    dbRaw,
    blobs,
  });
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
  return { bytes, manifest, fileName: `ecu-master-lab-backup-${stamp}.zip` };
}
