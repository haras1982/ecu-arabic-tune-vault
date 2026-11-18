/**
 * Binary inspection, multi-factor matching and output generation.
 * Pure functions over Uint8Array — swap for a native engine later.
 */
import type { BinAnalysis, EcuType, MatchOutcome, SoftwareRecord, BinaryComparison, ReferenceDiff } from "./ecuTypes";

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Extract printable ASCII runs (len >= 4) from the buffer. */
export function extractAsciiStrings(data: Uint8Array, minLen = 4, limit = 20000): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < data.length && out.length < limit; i++) {
    const c = data[i];
    if (c === undefined) continue;
    if (c >= 0x20 && c < 0x7f) cur += String.fromCharCode(c);
    else { if (cur.length >= minLen) out.push(cur); cur = ""; }
  }
  if (cur.length >= minLen) out.push(cur);
  return out;
}

// Bosch: 103xxxxxxx and 1037xxxxxx; Bosch/Delphi "10SW" + 6 digits (often followed by a version suffix, e.g. 10SW0196141200G00I);
// Delphi 28xxxxxx. Lookarounds instead of \b so adjacent digits/letters (common in real dumps & filenames) don't break matching.
const SW_PATTERNS = [/(?<![0-9])(10[0-9]{8})(?![0-9])/g, /(?<![0-9])([0-9]{2}SW[0-9]{6})/gi, /(?<![0-9])(28[0-9]{6})(?![0-9])/g];
export const KNOWN_MCUS = ["TC1793", "TC1797", "TC1796", "TC1767", "TC1766", "TC1782", "TC277", "TC298", "TC275", "SPC56", "MPC5674", "MPC563", "MPC564"];

export function detectSoftwareNumbers(strings: string[]): string[] {
  const found = new Set<string>();
  for (const s of strings) for (const re of SW_PATTERNS) for (const m of s.matchAll(re)) { const value = m[1]; if (value) found.add(value.toUpperCase()); }
  return [...found];
}

export function detectEcuCodes(strings: string[], known: EcuType[]): string[] {
  const found = new Set<string>();
  const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");
  for (const e of known) {
    const code = norm(e.code);
    if (code && strings.some((s) => norm(s).includes(code))) found.add(e.code);
  }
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
  const base = { fileName, sizeBytes: data.length, detectedSoftwareNumbers: [], detectedEcuCodes: [], fileNameSoftwareNumbers: detectSoftwareNumbers([fileName]), detectedMcus: [] as string[], fileNameMcus: detectMcus(fileName) };
  if (data.length === 0) return { ...base, sha256: "", readable: false, error: "الملف فارغ (0 بايت)" };
  const sha256 = await sha256Hex(data);
  const strings = extractAsciiStrings(data);
  return { ...base, sha256, detectedSoftwareNumbers: detectSoftwareNumbers(strings), detectedEcuCodes: detectEcuCodes(strings, known), detectedMcus: detectMcus(strings.join(" ")), readable: true };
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
  const records = software.filter((s) => candidates.some((c) => up(c) === up(s.softwareNumber) || up(s.softwareNumber).startsWith(up(c))));
  if (!records.length) return { kind: "B", analysis: a, softwareNumber: candidates[0] ?? null, ecuCode: a.detectedEcuCodes[0] ?? null };
  const exact = records.filter((s) => s.original?.sha256 === a.sha256);
  const rec = exact.length === 1 ? exact[0] : records[0];
  if (!rec) return { kind: "C", analysis: a, reasons: ["تعذر اختيار مرجع فريد."] };

  const ecu = ecus.find((e) => e.id === rec.ecuTypeId);
  const reasons: string[] = [];
  if (exact.length > 1 || (!exact.length && records.length > 1)) reasons.push("أكثر من مرجع محتمل؛ لا يمكن اختيار أول سجل تلقائياً.");
  if (!a.detectedSoftwareNumbers.length) reasons.push("رقم Software موجود في الاسم فقط؛ لا توجد أدلة من المحتوى.");
  if (!rec.original) reasons.push("لا يوجد ملف أصلي مرجعي.");
  else if (rec.original.sha256 !== a.sha256) reasons.push("بصمة الملف المرفوع لا تطابق المرجع الأصلي بالكامل؛ اختلافات الهوية أو البنية غير الموثقة مرفوضة.");
  if (!ecu) reasons.push("نوع ECU المرتبط بالسجل غير موجود.");
  else {
    if (a.detectedMcus.length && !a.detectedMcus.every((m) => up(ecu.mcu).includes(m))) reasons.push("توقيع المعالج في المحتوى لا يطابق المرجع.");
    if (a.detectedEcuCodes.length === 0) reasons.push(`لم يتم العثور على توقيع ECU (${ecu.code}) داخل الملف.`);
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

/**
 * Byte-level diff between original and modified (same size).
 * `gap` = maximum number of UNCHANGED bytes allowed inside one merged region (0 = only strictly contiguous changes).
 */
export function computeDiff(original: Uint8Array, modified: Uint8Array, gap = 8): DiffRegion[] {
  if (original.length !== modified.length) throw new Error("حجم الملف المعدّل لا يطابق الأصلي");
  if (!Number.isInteger(gap) || gap < 0) throw new Error("قيمة gap غير صالحة");
  const regions: DiffRegion[] = [];
  let i = 0;
  while (i < original.length) {
    if (original[i] === modified[i]) { i++; continue; }
    const start = i; let end = i, j = i + 1;
    // Previously `j - end <= gap` meant gap=0 split every contiguous run into 1-byte regions.
    while (j < original.length && j - end <= gap + 1) { if (original[j] !== modified[j]) end = j; j++; }
    regions.push({ offset: start, original: original.slice(start, end + 1), modified: modified.slice(start, end + 1) });
    i = end + 1;
  }
  return regions;
}

export interface PatchResult {
  data: Uint8Array; sha256: string; regions: number; bytesChanged: number; conflicts: number[];
  /** true when the output equals the library's modified file byte-for-byte — this is a verified copy, NOT a transfer to another version. */
  identicalToLibraryModified: boolean;
}

/**
 * Apply the original→modified differences onto the uploaded input.
 * Every patched region must contain exactly the library original's bytes in the input; otherwise it is a conflict and nothing is written.
 * The input buffer is never mutated. NOTE: ECU checksums are NOT recalculated.
 */
export async function applyDiff(input: Uint8Array, regions: DiffRegion[]): Promise<PatchResult> {
  const out = new Uint8Array(input);
  const conflicts: number[] = [];
  for (const r of regions) {
    if (!Number.isSafeInteger(r.offset) || r.offset < 0 || r.original.length === 0 || r.original.length !== r.modified.length) throw new Error("منطقة تعديل غير صالحة");
    if (r.offset + r.original.length > input.length) { conflicts.push(r.offset); continue; }
    for (let k = 0; k < r.original.length; k++) if (input[r.offset + k] !== r.original[k]) { conflicts.push(r.offset); break; }
  }
  if (regions.length === 0) throw new Error("لا توجد فروقات بين الملف الأصلي والمعدّل في المكتبة");
  if (conflicts.length) throw new Error(`الملف المرفوع لا يطابق الأصلي في ${conflicts.length} منطقة تعديل (أول إزاحة 0x${conflicts[0]?.toString(16).toUpperCase()}) — لم يتم تطبيق أي تعديل.`);
  const sorted = [...regions].sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < sorted.length; i++) { const prev = sorted[i - 1]; const next = sorted[i]; if (prev && next && prev.offset + prev.original.length > next.offset) throw new Error("مناطق تعديل متداخلة"); }
  let bytesChanged = 0;
  for (const r of regions) { out.set(r.modified, r.offset); for (let k = 0; k < r.original.length; k++) if (r.original[k] !== r.modified[k]) bytesChanged++; }
  if (bytesChanged === 0) throw new Error("لم يتم تغيير أي بايت فعلياً");
  return { data: out, sha256: await sha256Hex(out), regions: regions.length, bytesChanged, conflicts, identicalToLibraryModified: false };
}

/** Test helper: builds a binary of the given size with an ASCII header. */
export function buildTestBinary(ecuCode: string, softwareNumber: string, sizeBytes: number, fill = 0xff): Uint8Array {
  // Synthetic file for engine tests only — never a real ECU image.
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


/** Exact changed ranges; stored hex allows later review without fabricating bytes. */
export async function compareBinaries(original: Uint8Array, modified: Uint8Array): Promise<BinaryComparison> {
  const regions = computeDiff(original, modified, 0);
  const hex = (data: Uint8Array) => Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
  return {
    version: 2, originalSha256: await sha256Hex(original), modifiedSha256: await sha256Hex(modified),
    sizeBytes: original.length, bytesChanged: countDifferingBytes(original, modified),
    regions: regions.map((r) => ({ offset: r.offset, length: r.original.length, originalHex: hex(r.original), modifiedHex: hex(r.modified) })),
    comparedAt: new Date().toISOString(),
  };
}

export function countDifferingBytes(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) throw new Error("لا يمكن عدّ الفروقات بين ملفين بحجمين مختلفين");
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

/**
 * Real comparison of an uploaded file against a library reference original. Informational only:
 * it never makes a file compatible and never authorises transferring a modification.
 */
export async function compareToReference(input: Uint8Array, reference: Uint8Array, maxOffsets = 20): Promise<ReferenceDiff> {
  const referenceSha256 = await sha256Hex(reference);
  const sameSize = input.length === reference.length;
  if (!sameSize) return { referenceSha256, sameSize, inputSizeBytes: input.length, referenceSizeBytes: reference.length, bytesDiffering: null, regionCount: null, firstOffsets: [] };
  const regions = computeDiff(reference, input, 0);
  return {
    referenceSha256, sameSize, inputSizeBytes: input.length, referenceSizeBytes: reference.length,
    bytesDiffering: countDifferingBytes(reference, input), regionCount: regions.length,
    firstOffsets: regions.slice(0, maxOffsets).map((r) => r.offset),
  };
}

/** A label never proves safety. Reject known disabling requests, then require a trusted semantic adapter. */
export function modificationPolicy(tag: string, notes = ""): { allowed: false; reason: string } | { allowed: true } {
  const text = tag + " " + notes;
  if (/\b(dpf|egr|adblue|scr|dtc|abs|esp|airbag|srs|o2|lambda|immo)\b|emission|diagnostic|defeat|delete|\boff\b|تعطيل|إلغاء|الغاء|انبعاث|تشخيص|وسائد|فرامل/i.test(text)) {
    return { allowed: false, reason: "تعديل مرتبط بالانبعاثات أو السلامة أو التشخيص أو تعطيل الأنظمة؛ نقل التعديل محظور." };
  }
  return { allowed: true };
}

/** Only code-installed, audited adapters may classify maps and validate native ECU checksums. Not UI approvals. */
export interface VerifiedEcuAdapter {
  verify(original: Uint8Array, modified: Uint8Array, ecu: EcuType, regions: DiffRegion[]): Promise<{ allowed: boolean; checksumValid: boolean; reason: string }>;
}
const verifiedAdapters: Readonly<Record<string, VerifiedEcuAdapter>> = {};

export async function processVerifiedModification(input: Uint8Array, original: Uint8Array, modified: Uint8Array, record: SoftwareRecord, ecu: EcuType): Promise<PatchResult> {
  const policy = modificationPolicy(record.modified?.tag ?? "", record.notes);
  if (!policy.allowed) throw new Error(policy.reason);
  if (!record.original || !record.modified) throw new Error("المرجع الأصلي والمعدّل مطلوبان");
  if (input.length !== original.length || original.length !== modified.length || original.length !== record.original.sizeBytes || modified.length !== record.modified.sizeBytes) throw new Error("حجم الملفات أو البيانات الوصفية غير متطابق");
  const [inputSha, originalSha, modifiedSha] = await Promise.all([sha256Hex(input), sha256Hex(original), sha256Hex(modified)]);
  if (originalSha !== record.original.sha256 || modifiedSha !== record.modified.sha256) throw new Error("بصمة بيانات المرجع لا تطابق السجل؛ المعالجة محظورة");
  if (inputSha !== originalSha) throw new Error("الملف المرفوع يختلف عن المرجع؛ نقل تعديل إلى إصدار آخر محظور");
  const regions = computeDiff(original, modified, 0);
  if (!regions.length) throw new Error("لا يوجد تعديل فعلي بين الأصلي والمعدّل");
  const adapter = verifiedAdapters[ecu.code.toUpperCase()];
  if (!adapter) throw new Error("لا يوجد محلّل خرائط ومدقق Checksum موثّق لهذا الإصدار؛ الفروقات مجهولة الأثر ولن تُنقل، حتى مع تطابق Software.");
  const validation = await adapter.verify(new Uint8Array(original), new Uint8Array(modified), ecu, regions);
  if (!validation.allowed || !validation.checksumValid) throw new Error(validation.reason || "فشل التحقق الدلالي أو Checksum");
  const result = await applyDiff(input, regions);
  if (result.data.length !== input.length || result.sha256 === inputSha || result.sha256 !== modifiedSha) throw new Error("فشل التحقق من الملف الناتج");
  const outputCheck = await adapter.verify(new Uint8Array(original), new Uint8Array(result.data), ecu, computeDiff(original, result.data, 0));
  if (!outputCheck.allowed || !outputCheck.checksumValid) throw new Error("فشل التحقق النهائي من الملف الناتج");
  // Input == reference original, so the output is necessarily the library modified file. Report it honestly as a copy.
  return { ...result, identicalToLibraryModified: true };
}

export function processingReadiness(record: SoftwareRecord, ecu: EcuType): string | null {
  const policy = modificationPolicy(record.modified?.tag ?? "", record.notes);
  if (!policy.allowed) return policy.reason;
  if (!verifiedAdapters[ecu.code.toUpperCase()]) return "المعالجة محظورة: لا يتوفر محلّل خرائط ومدقق Checksum موثّق لهذا الإصدار؛ لا يمكن إثبات سلامة الفروقات.";
  return null;
}
