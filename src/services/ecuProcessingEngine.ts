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

const SW_PATTERNS = [/\b(10[0-9]{8})\b/g, /\b([0-9]{2}SW[0-9]{6})\b/g, /\b(28[0-9]{6})\b/g];

export function detectSoftwareNumbers(strings: string[]): string[] {
  const found = new Set<string>();
  for (const s of strings) for (const re of SW_PATTERNS) for (const m of s.matchAll(re)) found.add(m[1]!);
  return [...found];
}

export function detectEcuCodes(strings: string[], known: EcuType[]): string[] {
  const found = new Set<string>();
  const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const joined = norm(strings.join(" "));
  for (const e of known) if (joined.includes(norm(e.code))) found.add(e.code);
  return [...found];
}

export async function analyzeBinary(fileName: string, data: Uint8Array, known: EcuType[]): Promise<BinAnalysis> {
  if (data.length === 0) return { fileName, sizeBytes: 0, sha256: "", detectedSoftwareNumbers: [], detectedEcuCodes: [], readable: false, error: "الملف فارغ (0 بايت)" };
  const sha256 = await sha256Hex(data);
  const strings = extractAsciiStrings(data);
  return { fileName, sizeBytes: data.length, sha256, detectedSoftwareNumbers: detectSoftwareNumbers(strings), detectedEcuCodes: detectEcuCodes(strings, known), readable: true };
}

/**
 * Strict rule: Software Number + ECU Type + exact byte size must all agree,
 * and a real modified binary must exist. No fabricated results.
 */
export function matchAnalysis(a: BinAnalysis, software: SoftwareRecord[], ecus: EcuType[], hasModifiedData: (r: SoftwareRecord) => boolean): MatchOutcome {
  if (!a.readable) return { kind: "C", analysis: a, reasons: [a.error ?? "تعذر قراءة الملف"] };
  if (a.detectedSoftwareNumbers.length === 0)
    return { kind: "C", analysis: a, reasons: ["لم يتم العثور على أي رقم Software داخل محتوى الملف الثنائي — قد يكون الملف تالفاً أو قراءة جزئية."] };

  const rec = software.find((s) => a.detectedSoftwareNumbers.includes(s.softwareNumber));
  if (!rec) return { kind: "B", analysis: a, softwareNumber: a.detectedSoftwareNumbers[0] ?? null, ecuCode: a.detectedEcuCodes[0] ?? null };

  const ecu = ecus.find((e) => e.id === rec.ecuTypeId);
  const reasons: string[] = [];
  if (!ecu) reasons.push("نوع ECU المرتبط بالسجل غير موجود.");
  else {
    if (a.detectedEcuCodes.length === 0) reasons.push(`لم يتم العثور على توقيع ECU (${ecu.code}) داخل الملف.`);
    else if (!a.detectedEcuCodes.includes(ecu.code)) reasons.push(`نوع ECU في الملف (${a.detectedEcuCodes.join(", ")}) لا يطابق السجل (${ecu.code}).`);
  }
  const expected = rec.original?.sizeBytes ?? ecu?.expectedSizeBytes;
  if (expected !== undefined && a.sizeBytes !== expected) reasons.push(`حجم الملف ${a.sizeBytes.toLocaleString("en")} بايت لا يطابق الحجم المسجل ${expected.toLocaleString("en")} بايت.`);
  if (!rec.modified) reasons.push("لا يوجد ملف معدّل مسجل لهذا السوفت وير في المكتبة.");
  else if (!hasModifiedData(rec)) reasons.push("بيانات الملف المعدّل غير متوفرة في هذه الجلسة — أعد رفع الملف المعدّل في المكتبة.");

  if (reasons.length || !ecu) return ecu ? { kind: "C", analysis: a, reasons, record: rec, ecu } : { kind: "C", analysis: a, reasons, record: rec };
  return { kind: "A", analysis: a, record: rec, ecu };
}

/** Produce output: a fresh copy of the verified modified binary. Input buffer is never mutated. */
export async function generateOutput(modified: Uint8Array, expectedSha: string): Promise<{ data: Uint8Array; sha256: string }> {
  const copy = new Uint8Array(modified);
  const sha = await sha256Hex(copy);
  if (expectedSha && sha !== expectedSha) throw new Error("فشل التحقق من سلامة الملف المعدّل (SHA-256 mismatch)");
  return { data: copy, sha256: sha };
}

/** Test helper: builds a binary of the given size with an ASCII header. */
export function buildTestBinary(ecuCode: string, softwareNumber: string, sizeBytes: number, fill = 0xff): Uint8Array {
  const data = new Uint8Array(sizeBytes).fill(fill);
  const header = new TextEncoder().encode(`\0${ecuCode}\0SW:${softwareNumber}\0ECU-MASTER-TEST\0`);
  data.set(header.slice(0, sizeBytes), Math.min(0x100, Math.max(0, sizeBytes - header.length)));
  return data;
}

export function downloadBytes(data: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const formatSize = (b: number) => (b >= 1024 * 1024 ? `${(b / 1048576).toFixed(b % 1048576 ? 2 : 0)} MB` : b >= 1024 ? `${(b / 1024).toFixed(b % 1024 ? 1 : 0)} KB` : `${b} B`);
