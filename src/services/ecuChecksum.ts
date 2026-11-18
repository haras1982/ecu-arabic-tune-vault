/**
 * Generic, publicly documented checksum algorithms.
 *
 * IMPORTANT: none of these is claimed to be "the" checksum of any ECU. A profile only becomes usable when
 * each of its rules reproduces the value already stored in BOTH real reference files (original and modified)
 * — see selfTestRules(). Proprietary ECU checksums (e.g. Bosch EDC17/MED17 multi-block, MD1 signatures)
 * are not implemented here and cannot be expressed with these rules.
 */
import type { ByteRange, ChecksumAlgorithm, ChecksumRule } from "./ecuTypes";

export const CHECKSUM_ALGORITHMS: Record<
  ChecksumAlgorithm,
  {
    label: string;
    size: 1 | 2 | 4;
    word: 1 | 2 | 4;
    strength: "weak" | "medium" | "strong";
    doc: string;
  }
> = {
  crc32: {
    label: "CRC-32 (IEEE 802.3)",
    size: 4,
    word: 1,
    strength: "strong",
    doc: "poly 0x04C11DB7 reflected, init 0xFFFFFFFF, xorout 0xFFFFFFFF",
  },
  "crc16-ccitt": {
    label: "CRC-16/CCITT-FALSE",
    size: 2,
    word: 1,
    strength: "medium",
    doc: "poly 0x1021, init 0xFFFF, no reflection, xorout 0",
  },
  sum8: {
    label: "Sum of bytes (8-bit)",
    size: 1,
    word: 1,
    strength: "weak",
    doc: "sum of bytes mod 2^8",
  },
  "sum16-be": {
    label: "Sum of 16-bit words (BE)",
    size: 2,
    word: 2,
    strength: "weak",
    doc: "sum of big-endian 16-bit words mod 2^16",
  },
  "sum16-le": {
    label: "Sum of 16-bit words (LE)",
    size: 2,
    word: 2,
    strength: "weak",
    doc: "sum of little-endian 16-bit words mod 2^16",
  },
  "sum32-be": {
    label: "Sum of 32-bit words (BE)",
    size: 4,
    word: 4,
    strength: "medium",
    doc: "sum of big-endian 32-bit words mod 2^32",
  },
  "sum32-le": {
    label: "Sum of 32-bit words (LE)",
    size: 4,
    word: 4,
    strength: "medium",
    doc: "sum of little-endian 32-bit words mod 2^32",
  },
};

const MASK = { 1: 0xff, 2: 0xffff, 4: 0xffffffff } as const;

let crc32Table: Uint32Array | null = null;
function crc32TableGet(): Uint32Array {
  if (crc32Table) return crc32Table;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  crc32Table = t;
  return t;
}

function crc32(data: Uint8Array, ranges: ByteRange[]): number {
  const t = crc32TableGet();
  let c = 0xffffffff;
  for (const r of ranges)
    for (let i = r.start; i < r.end; i++) c = (t[(c ^ (data[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function crc16ccitt(data: Uint8Array, ranges: ByteRange[]): number {
  let c = 0xffff;
  for (const r of ranges)
    for (let i = r.start; i < r.end; i++) {
      c ^= (data[i] ?? 0) << 8;
      for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
    }
  return c;
}

function readWord(data: Uint8Array, i: number, size: 1 | 2 | 4, endian: "be" | "le"): number {
  const b = (k: number) => data[i + k] ?? 0;
  if (size === 1) return b(0);
  if (size === 2) return endian === "be" ? (b(0) << 8) | b(1) : (b(1) << 8) | b(0);
  return endian === "be"
    ? ((b(0) << 24) | (b(1) << 16) | (b(2) << 8) | b(3)) >>> 0
    : ((b(3) << 24) | (b(2) << 16) | (b(1) << 8) | b(0)) >>> 0;
}

function sum(data: Uint8Array, ranges: ByteRange[], word: 1 | 2 | 4, endian: "be" | "le"): number {
  let s = 0;
  for (const r of ranges)
    for (let i = r.start; i < r.end; i += word)
      s =
        word === 4
          ? (s + readWord(data, i, 4, endian)) >>> 0
          : (s + readWord(data, i, word, endian)) & MASK[word];
  return s;
}

export function checksumSize(rule: Pick<ChecksumRule, "algorithm">): 1 | 2 | 4 {
  return CHECKSUM_ALGORITHMS[rule.algorithm].size;
}

/** Byte offsets occupied by the stored checksum value. */
export function storeRange(rule: ChecksumRule): ByteRange {
  return { start: rule.storeOffset, end: rule.storeOffset + checksumSize(rule) };
}

export function computeChecksum(rule: ChecksumRule, data: Uint8Array): number {
  const alg = CHECKSUM_ALGORITHMS[rule.algorithm];
  const raw =
    rule.algorithm === "crc32"
      ? crc32(data, rule.ranges)
      : rule.algorithm === "crc16-ccitt"
        ? crc16ccitt(data, rule.ranges)
        : rule.algorithm === "sum8"
          ? sum(data, rule.ranges, 1, "be")
          : sum(data, rule.ranges, alg.word, rule.algorithm.endsWith("-le") ? "le" : "be");
  const mask = MASK[alg.size];
  if (rule.complement === "ones") return (~raw & mask) >>> 0;
  if (rule.complement === "twos") return ((~raw + 1) & mask) >>> 0;
  return (raw & mask) >>> 0;
}

export function readStoredChecksum(rule: ChecksumRule, data: Uint8Array): number {
  return readWord(data, rule.storeOffset, checksumSize(rule), rule.storeEndian);
}

/** Writes in place — callers must only pass their own output buffer. */
export function writeStoredChecksum(rule: ChecksumRule, data: Uint8Array, value: number): void {
  const size = checksumSize(rule);
  for (let k = 0; k < size; k++) {
    const shift = rule.storeEndian === "be" ? 8 * (size - 1 - k) : 8 * k;
    data[rule.storeOffset + k] = (value >>> shift) & 0xff;
  }
}

export const overlaps = (a: ByteRange, b: ByteRange) => a.start < b.end && b.start < a.end;

/** Structural validation of a rule against a file size. Returns human-readable errors (empty = valid). */
export function validateRuleShape(rule: ChecksumRule, fileSize: number): string[] {
  const errors: string[] = [];
  const alg = CHECKSUM_ALGORITHMS[rule.algorithm];
  if (!alg) return [`خوارزمية غير معروفة: ${String(rule.algorithm)}`];
  if (!rule.ranges.length) errors.push("لا توجد نطاقات يغطيها Checksum");
  for (const r of rule.ranges) {
    if (
      !Number.isSafeInteger(r.start) ||
      !Number.isSafeInteger(r.end) ||
      r.start < 0 ||
      r.end > fileSize ||
      r.start >= r.end
    )
      errors.push(`نطاق غير صالح 0x${r.start.toString(16)}–0x${r.end.toString(16)}`);
    else if ((r.end - r.start) % alg.word !== 0)
      errors.push(`طول النطاق 0x${r.start.toString(16)} ليس من مضاعفات ${alg.word} بايت`);
  }
  const st = storeRange(rule);
  if (!Number.isSafeInteger(rule.storeOffset) || st.start < 0 || st.end > fileSize)
    errors.push("موضع تخزين Checksum خارج الملف");
  else if (rule.ranges.some((r) => overlaps(r, st)))
    errors.push("موضع تخزين Checksum يقع داخل النطاق الذي يغطيه — غير مدعوم");
  return errors;
}

export function verifyRule(
  rule: ChecksumRule,
  data: Uint8Array,
): { ok: boolean; computed: number; stored: number } {
  const computed = computeChecksum(rule, data);
  const stored = readStoredChecksum(rule, data);
  return { ok: computed === stored, computed, stored };
}

export const hex = (v: number, size: number) =>
  "0x" +
  v
    .toString(16)
    .toUpperCase()
    .padStart(size * 2, "0");
