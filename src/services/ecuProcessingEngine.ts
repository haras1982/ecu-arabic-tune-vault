/**
 * Binary inspection, multi-factor matching and output generation.
 * Pure functions over Uint8Array — swap for a native engine later.
 */
import type { BinAnalysis, EcuType, MatchOutcome, SoftwareRecord } from "./ecuTypes";

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Extract printable ASCII runs (len >= 4) from the buffer. */
export function extractAsciiStrings(data: Uint8Array, minLen = 4, limit = 20000): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < data.length && out.length < limit; i++) {
    const c = data[i]!;
    if (c >= 0x20 && c < 0x7f) cur += String.fromCharCode(c);
    else { if (cur.length >= minLen) out.push(cur); cur = ""; }
  }
  if (cur.length >= minLen) out.push(cur);
  return out;
}

// Bosch: 103xxxxxxx and 1037xxxxxx; Bosch/Delphi "10SW" + 6 digits (often followed by a version suffix, e.g. 10SW0196141200G00I);
// Delphi 28xxxxxx. Lookarounds instead of \b so adjacent digits/letters (common in real dumps & filenames) don't break matching.
const SW_PATTERNS = [/(?<![0-9])(10[0-9]{8})(?![0-9])/g, /(?<![0-9])([0-9]{2}SW[0-9]{6})/gi, /(?<![0-9])(28[0-9]{6})(?![0-9])/g];
export const KNOWN_MCUS = ["TC1793", "TC1797", "TC1796", "TC1767", "TC1766", "TC1782", "TC277", "TC298", "TC275", "SPC56", "MPC5674"];

export function detectSoftwareNumbers(strings: string[]): string[] {
  const found = new Set<string>();
  for (const s of strings) for (const re of SW_PATTERNS) for (const m of s.matchAll(re)) found.add(m[1]!.toUpperCase());
  return [...found];
}

export function detectEcuCodes(strings: string[], known: EcuType[]): string[] {
  const found = new Set<string>();
  const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const joined = norm(strings.join(" "));
  for (const e of known) if (joined.includes(norm(e.code))) found.add(e.code);
  return [...found];
}

export function detectMcus(text: string): string[] {
  const t = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return KNOWN_MCUS.filter((m) => t.includes(m));
}

/** File name validation — never relies on MIME type (Android often sends application/octet-stream or ""). */
export function validateBinFile(name: string, sizeBytes: number): { ok: true } | { ok: false; error: string } {
  const n = (name ?? "").trim().toLowerCase();
  if (sizeBytes === 0) return { ok: false, error: "الملف فارغ (0 بايت) — قد يكون النسخ من الهاتف لم يكتمل." };
  // Real-world names often carry notes after the extension, e.g. "x.bin - dtc p24c6 p24c7" or "x.bin (stage1)".
  if (/\.(bin|ori|mod|ols|dump|org|full|flash)(?![a-z0-9])/.test(n)) return { ok: true };
  const dot = n.lastIndexOf(".");
  const ext = dot >= 0 ? n.slice(dot + 1) : "";
  const REJECT = /^(jpe?g|png|gif|webp|heic|pdf|docx?|xlsx?|pptx?|txt|zip|rar|7z|apk|mp[34]|mov|html?|json|csv)$/;
  // Extension-less (Android) or unknown suffixes: accept and inspect contents; only reject clearly non-binary types.
  if (ext === "" || !REJECT.test(ext)) return { ok: true };
  return { ok: false, error: `امتداد الملف ".${ext}" غير مدعوم — المطلوب ملف .bin` };
}

export async function analyzeBinary(fileName: string, data: Uint8Array, known: EcuType[]): Promise<BinAnalysis> {
  const base = { fileName, sizeBytes: data.length, detectedSoftwareNumbers: [], detectedEcuCodes: [], fileNameSoftwareNumbers: detectSoftwareNumbers([fileName]), detectedMcus: [] as string[] };
  if (data.length === 0) return { ...base, sha256: "", readable: false, error: "الملف فارغ (0 بايت)" };
  const sha256 = await sha256Hex(data);
  const strings = extractAsciiStrings(data);
  return { ...base, sha256, detectedSoftwareNumbers: detectSoftwareNumbers(strings), detectedEcuCodes: detectEcuCodes(strings, known), detectedMcus: detectMcus(strings.join(" ") + " " + fileName), readable: true };
}

/**
 * Strict rule: Software Number + ECU Type + exact byte size must all agree,
 * and a real modified binary must exist. No fabricated results.
 */
export function matchAnalysis(a: BinAnalysis, software: SoftwareRecord[], ecus: EcuType[], hasModifiedData: (r: SoftwareRecord) => boolean): MatchOutcome {
  if (!a.readable) return { kind: "C", analysis: a, reasons: [a.error ?? "تعذر قراءة الملف"] };
  const candidates = a.detectedSoftwareNumbers.length ? a.detectedSoftwareNumbers : a.fileNameSoftwareNumbers;
  if (candidates.length === 0)
    return { kind: "C", analysis: a, reasons: ["لم يتم العثور على رقم Software داخل محتوى الملف ولا في اسمه — قد يكون الملف تالفاً أو قراءة جزئية."] };

  const up = (x: string) => x.toUpperCase();
  const rec = software.find((s) => candidates.some((c) => up(c) === up(s.softwareNumber) || up(s.softwareNumber).startsWith(up(c))));
  if (!rec) return { kind: "B", analysis: a, softwareNumber: candidates[0] ?? null, ecuCode: a.detectedEcuCodes[0] ?? null };

  const ecu = ecus.find((e) => e.id === rec.ecuTypeId);
  const reasons: string[] = [];
  if (!ecu) reasons.push("نوع ECU المرتبط بالسجل غير موجود.");
  else {
    const mcuOk = !!ecu.mcu && a.detectedMcus.some((m) => up(ecu.mcu).replace(/[^A-Z0-9]/g, "").includes(m));
    if (a.detectedEcuCodes.length === 0 && !mcuOk) reasons.push(`لم يتم العثور على توقيع ECU (${ecu.code}) داخل الملف.`);
    else if (a.detectedEcuCodes.length > 0 && !a.detectedEcuCodes.includes(ecu.code)) reasons.push(`نوع ECU في الملف (${a.detectedEcuCodes.join(", ")}) لا يطابق السجل (${ecu.code}).`);
  }
  const expected = rec.original?.sizeBytes ?? ecu?.expectedSizeBytes;
  if (expected !== undefined && a.sizeBytes !== expected) reasons.push(`حجم الملف ${a.sizeBytes.toLocaleString("en")} بايت لا يطابق الحجم المسجل ${expected.toLocaleString("en")} بايت.`);
  if (!rec.modified) reasons.push("لا يوجد ملف معدّل مسجل لهذا السوفت وير في المكتبة.");
  else if (!hasModifiedData(rec)) reasons.push("بيانات الملف المعدّل غير متوفرة في هذه الجلسة — أعد رفع الملف المعدّل في المكتبة.");

  if (reasons.length || !ecu) return ecu ? { kind: "C", analysis: a, reasons, record: rec, ecu } : { kind: "C", analysis: a, reasons, record: rec };
  return { kind: "A", analysis: a, record: rec, ecu };
}

export interface DiffRegion { offset: number; original: Uint8Array; modified: Uint8Array }

/** Byte-level diff between original and modified (same size). Adjacent changes within `gap` bytes are merged. */
export function computeDiff(original: Uint8Array, modified: Uint8Array, gap = 8): DiffRegion[] {
  if (original.length !== modified.length) throw new Error("حجم الملف المعدّل لا يطابق الأصلي");
  const regions: DiffRegion[] = [];
  let i = 0;
  while (i < original.length) {
    if (original[i] === modified[i]) { i++; continue; }
    const start = i; let end = i, j = i;
    while (j < original.length && j - end <= gap) { if (original[j] !== modified[j]) end = j; j++; }
    regions.push({ offset: start, original: original.slice(start, end + 1), modified: modified.slice(start, end + 1) });
    i = end + 1;
  }
  return regions;
}

export interface PatchResult { data: Uint8Array; sha256: string; regions: number; bytesChanged: number; conflicts: number[] }

/**
 * Apply the original→modified differences onto the uploaded input.
 * Every patched region must contain exactly the library original's bytes in the input; otherwise it is a conflict and nothing is written.
 * The input buffer is never mutated. NOTE: ECU checksums are NOT recalculated.
 */
export async function applyDiff(input: Uint8Array, regions: DiffRegion[]): Promise<PatchResult> {
  const out = new Uint8Array(input);
  const conflicts: number[] = [];
  for (const r of regions) {
    if (r.offset + r.original.length > input.length) { conflicts.push(r.offset); continue; }
    for (let k = 0; k < r.original.length; k++) if (input[r.offset + k] !== r.original[k]) { conflicts.push(r.offset); break; }
  }
  if (regions.length === 0) throw new Error("لا توجد فروقات بين الملف الأصلي والمعدّل في المكتبة");
  if (conflicts.length) throw new Error(`الملف المرفوع لا يطابق الأصلي في ${conflicts.length} منطقة تعديل (أول إزاحة 0x${conflicts[0]!.toString(16).toUpperCase()}) — لم يتم تطبيق أي تعديل.`);
  let bytesChanged = 0;
  for (const r of regions) { out.set(r.modified, r.offset); for (let k = 0; k < r.original.length; k++) if (r.original[k] !== r.modified[k]) bytesChanged++; }
  return { data: out, sha256: await sha256Hex(out), regions: regions.length, bytesChanged, conflicts };
}

/** Test helper: builds a binary of the given size with an ASCII header. */
export function buildTestBinary(ecuCode: string, softwareNumber: string, sizeBytes: number, fill = 0xff): Uint8Array {
  const data = new Uint8Array(sizeBytes).fill(0xff);
  const header = new TextEncoder().encode(`\0${ecuCode}\0SW:${softwareNumber}\0ECU-MASTER-TEST\0`);
  data.set(header.slice(0, sizeBytes), Math.min(0x100, Math.max(0, sizeBytes - header.length)));
  if (fill !== 0xff) for (let i = 0x1000; i < Math.min(sizeBytes, 0x1100); i++) data[i] = fill; // modified map area
  return data;
}

export function downloadBytes(data: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const formatSize = (b: number) => (b >= 1024 * 1024 ? `${(b / 1048576).toFixed(b % 1048576 ? 2 : 0)} MB` : b >= 1024 ? `${(b / 1024).toFixed(b % 1024 ? 1 : 0)} KB` : `${b} B`);
