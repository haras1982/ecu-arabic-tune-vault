/**
 * Binary inspection, multi-factor matching and output generation.
 * Pure functions over Uint8Array — swap for a native engine later.
 */
import type {
  BinAnalysis,
  EcuType,
  ContentIdentity,
  MatchOutcome,
  ProcessingProfile,
  SoftwareRecord,
  BinaryComparison,
  ReferenceDiff,
} from "./ecuTypes";
import {
  evaluateTransfer as evaluateTransferCore,
  profilesFor,
  testProfileOnReference,
  validateProfileShape,
  type TransferDecision,
} from "./ecuTransferEngine";

export { profilesFor, testProfileOnReference, validateProfileShape, type TransferDecision };
export {
  CHECKSUM_ALGORITHMS,
  computeChecksum,
  readStoredChecksum,
  verifyRule,
} from "./ecuChecksum";
export { extractIdentifiers, identifyFile } from "./ecuIdentify";
export { compareMany, multiComparisonReport, toSavedComparison } from "./ecuCompare";

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Extract printable ASCII runs (len >= 4) from the buffer. */
export function extractAsciiStrings(data: Uint8Array, minLen = 4, limit = 20000): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < data.length && out.length < limit; i++) {
    const c = data[i];
    if (c === undefined) continue;
    if (c >= 0x20 && c < 0x7f) cur += String.fromCharCode(c);
    else {
      if (cur.length >= minLen) out.push(cur);
      cur = "";
    }
  }
  if (cur.length >= minLen) out.push(cur);
  return out;
}

// Bosch: 103xxxxxxx and 1037xxxxxx; Bosch/Delphi "10SW" + 6 digits (often followed by a version suffix, e.g. 10SW0196141200G00I);
// Delphi 28xxxxxx. Lookarounds instead of \b so adjacent digits/letters (common in real dumps & filenames) don't break matching.
const SW_PATTERNS = [
  /(?<![0-9])(10[0-9]{8})(?![0-9])/g,
  /(?<![0-9])([0-9]{2}SW[0-9]{6})/gi,
  /(?<![0-9])(28[0-9]{6})(?![0-9])/g,
  // Bosch 1037xxxxxx glued to its version token, e.g. "10375571021200D00N" → 1037557102.
  // Requires exactly 4 digits then a letter right after, so pure-digit runs are not split.
  /(?<![0-9])(1037[0-9]{6})(?=[0-9]{4}[A-Z])/gi,
];
export const KNOWN_MCUS = [
  "TC1793",
  "TC1797",
  "TC1796",
  "TC1767",
  "TC1766",
  "TC1782",
  "TC277",
  "TC298",
  "TC275",
  "SPC56",
  "MPC5674",
  "MPC563",
  "MPC564",
];

export function detectSoftwareNumbers(strings: string[]): string[] {
  const found = new Set<string>();
  for (const s of strings)
    for (const re of SW_PATTERNS)
      for (const m of s.matchAll(re)) {
        const value = m[1];
        if (value) found.add(value.toUpperCase());
      }
  return [...found];
}

/** Software numbers found in a binary's CONTENT (ASCII strings), never its name. */
export function contentSoftwareNumbers(data: Uint8Array): string[] {
  return detectSoftwareNumbers(extractAsciiStrings(data));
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
  const found = new Set(KNOWN_MCUS.filter((m) => t.includes(m)));
  // Bosch EDC17/MED17 startup-block label, e.g. "ME(D)/EDC17 SB_V23.00.01/1793" (seen in real TC1793 dumps).
  for (const m of text.toUpperCase().matchAll(/SB_V[0-9.]+\/(17[0-9]{2})(?![0-9])/g)) {
    const id = `TC${m[1] ?? ""}`;
    if (KNOWN_MCUS.includes(id)) found.add(id);
  }
  return [...found];
}

/** File name validation — never relies on MIME type (Android often sends application/octet-stream or ""). */
export function validateBinFile(
  name: string,
  sizeBytes: number,
): { ok: true } | { ok: false; error: string } {
  const n = (name ?? "").trim().toLowerCase();
  if (sizeBytes === 0)
    return { ok: false, error: "الملف فارغ (0 بايت) — قد يكون النسخ من الهاتف لم يكتمل." };
  // Real-world names often carry notes after the extension, e.g. "x.bin - dtc p24c6 p24c7" or "x.bin (stage1)".
  if (/\.(bin|ori|mod|ols|dump|org|full|flash)(?![a-z0-9])/.test(n)) return { ok: true };
  const dot = n.lastIndexOf(".");
  const ext = dot >= 0 ? n.slice(dot + 1) : "";
  const REJECT =
    /^(jpe?g|png|gif|webp|heic|pdf|docx?|xlsx?|pptx?|txt|zip|rar|7z|apk|mp[34]|mov|html?|json|csv)$/;
  // Extension-less (Android) or unknown suffixes: accept and inspect contents; only reject clearly non-binary types.
  if (ext === "" || !REJECT.test(ext)) return { ok: true };
  return { ok: false, error: `امتداد الملف ".${ext}" غير مدعوم — المطلوب ملف .bin` };
}

const MIN_ECU_BYTES = 1024;
const MAGICS: { name: string; bytes: number[] }[] = [
  { name: "PNG", bytes: [0x89, 0x50, 0x4e, 0x47] },
  { name: "JPEG", bytes: [0xff, 0xd8, 0xff] },
  { name: "GIF", bytes: [0x47, 0x49, 0x46, 0x38] },
  { name: "PDF", bytes: [0x25, 0x50, 0x44, 0x46] },
  { name: "ZIP/Office/APK", bytes: [0x50, 0x4b, 0x03, 0x04] },
  { name: "RAR", bytes: [0x52, 0x61, 0x72, 0x21] },
  { name: "7-Zip", bytes: [0x37, 0x7a, 0xbc, 0xaf] },
  { name: "GZIP", bytes: [0x1f, 0x8b] },
  { name: "ELF", bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { name: "Windows EXE", bytes: [0x4d, 0x5a] },
];

/**
 * Content-based sanity check — never relies on the extension. Rejects known non-ECU containers,
 * implausibly small files, uniform (blank/erased) data and plain text/HTML/JSON masquerading as a dump.
 */
export function inspectContent(data: Uint8Array): { ok: true } | { ok: false; error: string } {
  if (data.length === 0) return { ok: false, error: "الملف فارغ (0 بايت)" };
  for (const m of MAGICS)
    if (m.bytes.every((b, i) => data[i] === b))
      return { ok: false, error: `المحتوى ملف ${m.name} وليس نسخة ECU (الامتداد وحده لا يكفي).` };
  if (data.length < MIN_ECU_BYTES)
    return { ok: false, error: `الحجم ${data.length} بايت أصغر من أن يكون نسخة ECU.` };
  const first = data[0] as number;
  let uniform = true;
  for (let i = 1; i < data.length; i++)
    if (data[i] !== first) {
      uniform = false;
      break;
    }
  if (uniform)
    return {
      ok: false,
      error: `كل البايتات متطابقة (0x${first.toString(16).toUpperCase().padStart(2, "0")}) — ملف فارغ/ممسوح لا يحمل بيانات.`,
    };
  const head = data.subarray(0, Math.min(512, data.length));
  let printable = 0;
  for (const b of head)
    if ((b >= 0x20 && b < 0x7f) || b === 0x0a || b === 0x0d || b === 0x09) printable++;
  if (printable / head.length > 0.97)
    return { ok: false, error: "المحتوى نص عادي وليس بيانات ثنائية لـ ECU." };
  return { ok: true };
}

export async function analyzeBinary(
  fileName: string,
  data: Uint8Array,
  known: EcuType[],
): Promise<BinAnalysis> {
  const base = {
    fileName,
    sizeBytes: data.length,
    detectedSoftwareNumbers: [],
    detectedEcuCodes: [],
    fileNameSoftwareNumbers: detectSoftwareNumbers([fileName]),
    detectedMcus: [] as string[],
    fileNameMcus: detectMcus(fileName),
  };
  if (data.length === 0)
    return { ...base, sha256: "", readable: false, error: "الملف فارغ (0 بايت)" };
  const content = inspectContent(data);
  if (!content.ok) return { ...base, sha256: "", readable: false, error: content.error };
  const sha256 = await sha256Hex(data);
  const strings = extractAsciiStrings(data);
  return {
    ...base,
    sha256,
    detectedSoftwareNumbers: detectSoftwareNumbers(strings),
    detectedEcuCodes: detectEcuCodes(strings, known),
    detectedMcus: detectMcus(strings.join(" ")),
    readable: true,
  };
}

/**
 * Content-only matching. The decision uses the software number found in the file's BYTES and its SHA-256;
 * the file name is never used (it stays in `analysis.fileNameSoftwareNumbers` as a hint for the UI).
 *
 * - A = same content software number + byte-identical (SHA-256) to a stored reference original → accepted as
 *   that reference (still needs the modified file's data to process).
 * - S = same software number, different bytes, and ECU/MCU/size/signatures agree: only a CANDIDATE for
 *   rule-based transfer (evaluateTransfer decides). Never accepted automatically.
 * - B = software number found in content but no record carries it.
 * - C = rejected; `reasons` says why.
 */
export function matchAnalysis(
  a: BinAnalysis,
  software: SoftwareRecord[],
  ecus: EcuType[],
  hasModifiedData: (r: SoftwareRecord) => boolean,
): MatchOutcome {
  if (!a.readable)
    return {
      kind: "C",
      analysis: a,
      reasons: [a.error ?? "تعذر قراءة الملف"],
      identity: { status: "no-content-sw" },
    };
  const found = contentLibraryMatch(a, software);
  const identity = found.identity;
  if (identity.status === "no-content-sw")
    return {
      kind: "C",
      analysis: a,
      identity,
      reasons: [
        "لم يتم العثور على رقم Software داخل محتوى الملف — قد يكون الملف تالفاً أو قراءة جزئية." +
          (a.fileNameSoftwareNumbers.length
            ? ` (اسم الملف يذكر ${a.fileNameSoftwareNumbers.join(", ")} لكنه تلميح فقط ولا يُعتمد عليه.)`
            : ""),
      ],
    };
  if (identity.status === "not-registered")
    return {
      kind: "B",
      analysis: a,
      identity,
      softwareNumber: identity.softwareNumber,
      ecuCode: a.detectedEcuCodes[0] ?? null,
    };

  const up = (x: string) => x.toUpperCase();
  const records = found.records;

  if (identity.status === "reference-match") {
    // Bytes equal a stored reference original: size, signatures and MCU are those of the reference by definition.
    const rec = found.exact[0]!;
    const ecu = ecus.find((e) => e.id === rec.ecuTypeId);
    const reasons: string[] = [];
    if (found.exact.length > 1)
      reasons.push("الملف مطابق لأكثر من سجل مرجعي؛ لا يمكن اختيار سجل تلقائياً.");
    if (!ecu) reasons.push("نوع ECU المرتبط بالسجل غير موجود.");
    if (!rec.modified) reasons.push("لا يوجد ملف معدّل مسجل لهذا السوفت وير في المكتبة.");
    else if (!hasModifiedData(rec))
      reasons.push(
        "بيانات الملف المعدّل غير متوفرة في هذه الجلسة — أعد رفع الملف المعدّل في المكتبة.",
      );
    if (reasons.length || !ecu)
      return ecu
        ? { kind: "C", analysis: a, identity, reasons, record: rec, ecu }
        : { kind: "C", analysis: a, identity, reasons, record: rec };
    return { kind: "A", analysis: a, identity, record: rec, ecu };
  }

  // Same software number, different bytes: never accepted automatically.
  const rec = records[0]!;
  const ecu = ecus.find((e) => e.id === rec.ecuTypeId);
  const reasons: string[] = [];
  if (records.length > 1)
    reasons.push("أكثر من سجل بنفس رقم Software؛ لا يمكن اختيار أول سجل تلقائياً.");
  if (!rec.original) reasons.push("لا يوجد ملف أصلي مرجعي محفوظ لهذا السجل.");
  if (!ecu) reasons.push("نوع ECU المرتبط بالسجل غير موجود.");
  else {
    if (a.detectedMcus.length && !a.detectedMcus.every((m) => up(ecu.mcu).includes(m)))
      reasons.push("توقيع المعالج في المحتوى لا يطابق المرجع.");
    if (a.detectedEcuCodes.length === 0)
      reasons.push(`لم يتم العثور على توقيع ECU (${ecu.code}) داخل الملف.`);
    else if (!a.detectedEcuCodes.includes(ecu.code))
      reasons.push(
        `نوع ECU في الملف (${a.detectedEcuCodes.join(", ")}) لا يطابق السجل (${ecu.code}).`,
      );
  }
  const expected = rec.original?.sizeBytes ?? ecu?.expectedSizeBytes;
  if (expected !== undefined && a.sizeBytes !== expected)
    reasons.push(
      `حجم الملف ${a.sizeBytes.toLocaleString("en")} بايت لا يطابق الحجم المسجل ${expected.toLocaleString("en")} بايت.`,
    );
  if (!rec.modified) reasons.push("لا يوجد ملف معدّل مسجل لهذا السوفت وير في المكتبة.");
  else if (!hasModifiedData(rec))
    reasons.push(
      "بيانات الملف المعدّل غير متوفرة في هذه الجلسة — أعد رفع الملف المعدّل في المكتبة.",
    );

  if (reasons.length || !ecu)
    return ecu
      ? { kind: "C", analysis: a, identity, reasons, record: rec, ecu }
      : { kind: "C", analysis: a, identity, reasons, record: rec };
  return { kind: "S", analysis: a, identity, record: rec, ecu };
}

/** Software numbers a record is matched by: those extracted from its original's content, else the typed one. */
export function recordSoftwareNumbers(r: SoftwareRecord): string[] {
  return r.contentSoftwareNumbers?.length ? r.contentSoftwareNumbers : [r.softwareNumber];
}

/**
 * Finds library records for a file using content only: the software numbers found in the bytes and the SHA-256.
 * `records` = records sharing a content software number; `exact` = those whose stored original has the same SHA-256.
 */
export function contentLibraryMatch(
  a: Pick<BinAnalysis, "detectedSoftwareNumbers" | "sha256">,
  software: SoftwareRecord[],
): { identity: ContentIdentity; records: SoftwareRecord[]; exact: SoftwareRecord[] } {
  const up = (x: string) => x.trim().toUpperCase();
  const content = a.detectedSoftwareNumbers.map(up).filter(Boolean);
  if (!content.length) return { identity: { status: "no-content-sw" }, records: [], exact: [] };
  // A record number may carry a suffix the extractor doesn't (e.g. "10SW0196141200G00I" vs "10SW019614").
  const sameNumber = (n: string) => content.some((c) => n === c || n.startsWith(c));
  const records = software.filter((s) => recordSoftwareNumbers(s).map(up).some(sameNumber));
  const softwareNumber =
    content.find((c) =>
      records.some((s) =>
        recordSoftwareNumbers(s)
          .map(up)
          .some((n) => n === c || n.startsWith(c)),
      ),
    ) ?? content[0]!;
  if (!records.length)
    return { identity: { status: "not-registered", softwareNumber }, records, exact: [] };
  const exact = a.sha256 ? records.filter((s) => s.original?.sha256 === a.sha256) : [];
  return exact.length
    ? { identity: { status: "reference-match", softwareNumber }, records, exact }
    : { identity: { status: "same-sw-different-file", softwareNumber }, records, exact };
}

export interface DiffRegion {
  offset: number;
  original: Uint8Array;
  modified: Uint8Array;
}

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
    if (original[i] === modified[i]) {
      i++;
      continue;
    }
    const start = i;
    let end = i,
      j = i + 1;
    // Previously `j - end <= gap` meant gap=0 split every contiguous run into 1-byte regions.
    while (j < original.length && j - end <= gap + 1) {
      if (original[j] !== modified[j]) end = j;
      j++;
    }
    regions.push({
      offset: start,
      original: original.slice(start, end + 1),
      modified: modified.slice(start, end + 1),
    });
    i = end + 1;
  }
  return regions;
}

export interface PatchResult {
  data: Uint8Array;
  sha256: string;
  regions: number;
  bytesChanged: number;
  conflicts: number[];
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
    if (
      !Number.isSafeInteger(r.offset) ||
      r.offset < 0 ||
      r.original.length === 0 ||
      r.original.length !== r.modified.length
    )
      throw new Error("منطقة تعديل غير صالحة");
    if (r.offset + r.original.length > input.length) {
      conflicts.push(r.offset);
      continue;
    }
    for (let k = 0; k < r.original.length; k++)
      if (input[r.offset + k] !== r.original[k]) {
        conflicts.push(r.offset);
        break;
      }
  }
  if (regions.length === 0) throw new Error("لا توجد فروقات بين الملف الأصلي والمعدّل في المكتبة");
  if (conflicts.length)
    throw new Error(
      `الملف المرفوع لا يطابق الأصلي في ${conflicts.length} منطقة تعديل (أول إزاحة 0x${conflicts[0]?.toString(16).toUpperCase()}) — لم يتم تطبيق أي تعديل.`,
    );
  const sorted = [...regions].sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const next = sorted[i];
    if (prev && next && prev.offset + prev.original.length > next.offset)
      throw new Error("مناطق تعديل متداخلة");
  }
  let bytesChanged = 0;
  for (const r of regions) {
    out.set(r.modified, r.offset);
    for (let k = 0; k < r.original.length; k++) if (r.original[k] !== r.modified[k]) bytesChanged++;
  }
  if (bytesChanged === 0) throw new Error("لم يتم تغيير أي بايت فعلياً");
  return {
    data: out,
    sha256: await sha256Hex(out),
    regions: regions.length,
    bytesChanged,
    conflicts,
    identicalToLibraryModified: false,
  };
}

/** Test helper: builds a binary of the given size with an ASCII header. */
export function buildTestBinary(
  ecuCode: string,
  softwareNumber: string,
  sizeBytes: number,
  fill = 0xff,
): Uint8Array {
  // Synthetic file for engine tests only — never a real ECU image.
  const data = new Uint8Array(sizeBytes).fill(0xff);
  const header = new TextEncoder().encode(`\0${ecuCode}\0SW:${softwareNumber}\0ECU-MASTER-TEST\0`);
  data.set(header.slice(0, sizeBytes), Math.min(0x100, Math.max(0, sizeBytes - header.length)));
  if (fill !== 0xff) for (let i = 0x1000; i < Math.min(sizeBytes, 0x1100); i++) data[i] = fill; // modified map area
  return data;
}

export function downloadBytes(data: Uint8Array, name: string) {
  const url = URL.createObjectURL(
    new Blob([data as BlobPart], { type: "application/octet-stream" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const formatSize = (b: number) =>
  b >= 1024 * 1024
    ? `${(b / 1048576).toFixed(b % 1048576 ? 2 : 0)} MB`
    : b >= 1024
      ? `${(b / 1024).toFixed(b % 1024 ? 1 : 0)} KB`
      : `${b} B`;

/** Exact changed ranges; stored hex allows later review without fabricating bytes. */
export async function compareBinaries(
  original: Uint8Array,
  modified: Uint8Array,
): Promise<BinaryComparison> {
  const regions = computeDiff(original, modified, 0);
  const hex = (data: Uint8Array) =>
    Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
  return {
    version: 2,
    originalSha256: await sha256Hex(original),
    modifiedSha256: await sha256Hex(modified),
    sizeBytes: original.length,
    bytesChanged: countDifferingBytes(original, modified),
    regions: regions.map((r) => ({
      offset: r.offset,
      length: r.original.length,
      originalHex: hex(r.original),
      modifiedHex: hex(r.modified),
    })),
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
export async function compareToReference(
  input: Uint8Array,
  reference: Uint8Array,
  maxOffsets = 20,
): Promise<ReferenceDiff> {
  const referenceSha256 = await sha256Hex(reference);
  const sameSize = input.length === reference.length;
  if (!sameSize)
    return {
      referenceSha256,
      sameSize,
      inputSizeBytes: input.length,
      referenceSizeBytes: reference.length,
      bytesDiffering: null,
      regionCount: null,
      firstOffsets: [],
    };
  const regions = computeDiff(reference, input, 0);
  return {
    referenceSha256,
    sameSize,
    inputSizeBytes: input.length,
    referenceSizeBytes: reference.length,
    bytesDiffering: countDifferingBytes(reference, input),
    regionCount: regions.length,
    firstOffsets: regions.slice(0, maxOffsets).map((r) => r.offset),
  };
}

/** Cyrillic/Greek look-alikes folded to Latin so "ЕGR" (Cyrillic Е) cannot slip past the policy. */
const CONFUSABLES: Record<string, string> = {
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  х: "x",
  у: "y",
  і: "i",
  т: "t",
  к: "k",
  м: "m",
  н: "h",
  в: "b",
  α: "a",
  ε: "e",
  ο: "o",
  ρ: "p",
  ν: "v",
  τ: "t",
  κ: "k",
  μ: "m",
  η: "n",
  ι: "i",
  χ: "x",
};

/** Normalises a free-text tag so spacing/zero-width/full-width/look-alike tricks do not change its meaning. */
function normalizePolicyText(raw: string): { spaced: string; joinedRuns: string } {
  const folded = raw
    .normalize("NFKC")
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "")
    .toLowerCase()
    .replace(/[\u0370-\u03ff\u0400-\u04ff]/g, (c) => CONFUSABLES[c] ?? c);
  // Underscores/dashes/dots count as separators so file-name style tags ("DTC_P24C6", "off999") are caught.
  const spaced = folded.replace(/[_\-.]+/g, " ");
  // Runs of single characters ("d p f", "e_g_r", "p 2 0 0 2") are joined back into one word.
  const joinedRuns = [...spaced.matchAll(/(?<![a-z0-9])(?:[a-z0-9](?:\s+|$)){2,}/g)]
    .map((m) => m[0].replace(/\s+/g, ""))
    .join(" ");
  return { spaced, joinedRuns };
}

/** A label never proves safety. Reject known disabling requests, then require a trusted semantic adapter. */
export function modificationPolicy(
  tag: string,
  notes = "",
): { allowed: false; reason: string } | { allowed: true } {
  const { spaced, joinedRuns } = normalizePolicyText(tag + " " + notes);
  const terms =
    /\b(dpf|fap|gpf|opf|egr|adblue|def|scr|nox|urea|cat|catalyst|decat|decatted|dtc|mil|obd|abs|esp|airbag|srs|o2|lambda|immo|swirl|readiness|limiter)\b|ad\s?blue|particulate|emission|diagnostic|defeat|delete|removal|\boff(?![a-z])|تعطيل|إلغاء|الغاء|حذف|انبعاث|تشخيص|وسائد|فرامل|عادم|جزيئات/i;
  // Explicit OBD trouble codes (e.g. P24C6, U0100) indicate diagnostic suppression.
  const dtcCode = /\b[pcbu][0-3][0-9a-f]{3}\b/i;
  const hit = (t: string) => terms.test(t) || dtcCode.test(t);
  if (hit(spaced) || (joinedRuns && hit(joinedRuns))) {
    return {
      allowed: false,
      reason: "تعديل مرتبط بالانبعاثات أو السلامة أو التشخيص أو تعطيل الأنظمة؛ نقل التعديل محظور.",
    };
  }
  return { allowed: true };
}

/**
 * Decides whether the reference pair's modification can be moved onto `input`, using the UI-defined processing
 * profile for this ECU + software. Fail-closed; every check carries a reason. The output is always built from
 * `input`, never by returning the old modified file.
 */
export function evaluateTransfer(
  input: Uint8Array,
  original: Uint8Array,
  modified: Uint8Array,
  record: SoftwareRecord,
  ecu: EcuType,
  profiles: ProcessingProfile[],
): Promise<TransferDecision> {
  return evaluateTransferCore({
    input,
    original,
    modified,
    record,
    ecu,
    profiles,
    sha256: sha256Hex,
    policy: modificationPolicy,
  });
}

/** Quick pre-check for the UI (no file bytes needed). Returns a blocking reason or null. */
export function processingReadiness(
  record: SoftwareRecord,
  ecu: EcuType,
  profiles: ProcessingProfile[] = [],
): string | null {
  const policy = modificationPolicy(record.modified?.tag ?? "", record.notes);
  if (!policy.allowed) return policy.reason;
  const n = profilesFor(profiles, record, ecu).length;
  if (n === 0)
    return `المعالجة محظورة: لا يوجد ملف قواعد معالجة (مناطق خرائط + Checksum موثّق) لـ ${ecu.code} / ${record.softwareNumber}.`;
  if (n > 1) return "المعالجة محظورة: أكثر من ملف قواعد لنفس ECU/Software.";
  return null;
}
