/**
 * File comparison (distinct from compatibility). Pure byte analysis with region classification.
 * Classifies each differing region against a processing profile's regions WHEN one is supplied —
 * otherwise regions are reported as "unknown" rather than guessed.
 */
import type { SavedComparison, ByteRange, ProcessingProfile } from "./ecuTypes";
import { computeDiff, sha256Hex } from "./ecuProcessingEngine";

export type RegionZone = "identity" | "calibration" | "unknown";

export interface CompareRegion {
  offset: number;
  length: number;
  zone: RegionZone;
  zoneLabel: string;
  aHex: string;
  bHex: string;
}

export interface PairComparison {
  aName: string;
  bName: string;
  aSha: string;
  bSha: string;
  sizeA: number;
  sizeB: number;
  sameSize: boolean;
  bytesDiffering: number;
  diffPercent: number;
  regionCount: number;
  regions: CompareRegion[];
  /** true if regions were classified using a profile. */
  classified: boolean;
}

const inRanges = (i: number, ranges: ByteRange[]) => ranges.some((r) => i >= r.start && i < r.end);
const toHex = (d: Uint8Array) => Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");

function zoneOf(
  offset: number,
  length: number,
  profile?: ProcessingProfile,
): { zone: RegionZone; label: string } {
  if (!profile) return { zone: "unknown", label: "غير مصنّف (لا يوجد ملف قواعد)" };
  const mid = offset + Math.floor(length / 2);
  if (inRanges(mid, profile.identityRegions)) return { zone: "identity", label: "منطقة هوية" };
  if (inRanges(mid, profile.calibrationRegions))
    return { zone: "calibration", label: "منطقة معايرة" };
  // also check endpoints
  if (inRanges(offset, profile.identityRegions)) return { zone: "identity", label: "منطقة هوية" };
  if (inRanges(offset, profile.calibrationRegions))
    return { zone: "calibration", label: "منطقة معايرة" };
  return { zone: "unknown", label: "منطقة غير معرّفة" };
}

/** Compare two files; gap merges changes separated by at most `gap` unchanged bytes. */
export async function comparePair(
  a: { name: string; data: Uint8Array },
  b: { name: string; data: Uint8Array },
  profile?: ProcessingProfile,
  gap = 15,
  maxRegions = 5000,
): Promise<PairComparison> {
  const [aSha, bSha] = await Promise.all([sha256Hex(a.data), sha256Hex(b.data)]);
  const sameSize = a.data.length === b.data.length;
  if (!sameSize) {
    return {
      aName: a.name,
      bName: b.name,
      aSha,
      bSha,
      sizeA: a.data.length,
      sizeB: b.data.length,
      sameSize: false,
      bytesDiffering: -1,
      diffPercent: -1,
      regionCount: -1,
      regions: [],
      classified: !!profile,
    };
  }
  let differing = 0;
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) differing++;
  const raw = computeDiff(a.data, b.data, gap);
  const regions: CompareRegion[] = raw.slice(0, maxRegions).map((r) => {
    const z = zoneOf(r.offset, r.original.length, profile);
    return {
      offset: r.offset,
      length: r.original.length,
      zone: z.zone,
      zoneLabel: z.label,
      aHex: toHex(r.original),
      bHex: toHex(r.modified),
    };
  });
  return {
    aName: a.name,
    bName: b.name,
    aSha,
    bSha,
    sizeA: a.data.length,
    sizeB: b.data.length,
    sameSize: true,
    bytesDiffering: differing,
    diffPercent: a.data.length ? (differing / a.data.length) * 100 : 0,
    regionCount: raw.length,
    regions,
    classified: !!profile,
  };
}

/** Plain-text report of a comparison, suitable for download. */
export function comparisonReport(c: PairComparison): string {
  const L: string[] = [];
  L.push("ECU Master Lab — تقرير مقارنة");
  L.push("=".repeat(50));
  L.push(`الملف A: ${c.aName}`);
  L.push(`  SHA-256: ${c.aSha}`);
  L.push(`  الحجم: ${c.sizeA.toLocaleString("en")} بايت`);
  L.push(`الملف B: ${c.bName}`);
  L.push(`  SHA-256: ${c.bSha}`);
  L.push(`  الحجم: ${c.sizeB.toLocaleString("en")} بايت`);
  L.push("");
  if (!c.sameSize) {
    L.push("الحجمان مختلفان — لا تُجرى مقارنة بالإزاحة.");
    return L.join("\n");
  }
  L.push(`بايتات مختلفة: ${c.bytesDiffering.toLocaleString("en")} (${c.diffPercent.toFixed(4)}%)`);
  L.push(`عدد المناطق: ${c.regionCount}${c.classified ? "" : " — غير مصنّفة (لا يوجد ملف قواعد)"}`);
  L.push("");
  L.push("الإزاحة\tالطول\tالمنطقة\tA(hex)\tB(hex)");
  for (const r of c.regions)
    L.push(
      `0x${r.offset.toString(16).toUpperCase()}\t${r.length}\t${r.zoneLabel}\t${r.aHex.slice(0, 48)}\t${r.bHex.slice(0, 48)}`,
    );
  if (c.regionCount > c.regions.length)
    L.push(`… و${c.regionCount - c.regions.length} منطقة أخرى غير معروضة`);
  L.push("");
  L.push(`تاريخ التقرير: ${new Date().toISOString()}`);
  L.push("ملاحظة: هذا تقرير فروقات بايتية فقط؛ لا يثبت توافقاً ولا سلامة معايرة.");
  return L.join("\n");
}

/* ------------------------------------------------------------------ */
/* Multi-file comparison (2 or more files)                             */
/* ------------------------------------------------------------------ */

export interface MultiFileInput {
  name: string;
  data: Uint8Array;
  /** Content-derived identifiers, formatted "kind:value@0xOFFSET" — shown in the report only. */
  identifiers?: string[];
}

export interface MultiRegion {
  offset: number;
  length: number;
  zone: RegionZone;
  zoneLabel: string;
  /** Hex of each file over this region (same order as `files`), truncated to MAX_VALUE_BYTES. */
  values: string[];
  /** Index of files whose bytes differ from the base (file 0) in this region. */
  differing: number[];
}

export interface MultiComparison {
  files: { name: string; sha256: string; sizeBytes: number; identifiers: string[] }[];
  /** True when every file has the same size (region analysis needs it). */
  allSameSize: boolean;
  /** matrix[i][j] = differing bytes between file i and j; -1 when sizes differ. */
  matrix: number[][];
  /** Positions where at least one file differs from file 0. */
  regionCount: number;
  regions: MultiRegion[];
  /** Union of bytes where any file differs from file 0. */
  unionBytes: number;
  unionPercent: number;
  classified: boolean;
}

export const MAX_VALUE_BYTES = 256;

/** Compares N≥2 files byte by byte; regions are the union of differences against file 0. */
export async function compareMany(
  files: MultiFileInput[],
  profile?: ProcessingProfile,
  gap = 15,
  maxRegions = 5000,
): Promise<MultiComparison> {
  if (files.length < 2) throw new Error("المقارنة تحتاج ملفين على الأقل");
  const shas = await Promise.all(files.map((f) => sha256Hex(f.data)));
  const n = files.length;
  const base = files[0]!;
  const matrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const a = files[i]!.data;
      const b = files[j]!.data;
      let c = -1;
      if (a.length === b.length) {
        c = 0;
        for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) c++;
      }
      matrix[i]![j] = c;
      matrix[j]![i] = c;
    }
  const allSameSize = files.every((f) => f.data.length === base.data.length);
  const info = files.map((f, i) => ({
    name: f.name,
    sha256: shas[i]!,
    sizeBytes: f.data.length,
    identifiers: f.identifiers ?? [],
  }));
  if (!allSameSize)
    return {
      files: info,
      allSameSize,
      matrix,
      regionCount: -1,
      regions: [],
      unionBytes: -1,
      unionPercent: -1,
      classified: !!profile,
    };
  const len = base.data.length;
  const mask = new Uint8Array(len);
  let union = 0;
  for (let k = 0; k < len; k++) {
    const v = base.data[k];
    for (let i = 1; i < n; i++)
      if (files[i]!.data[k] !== v) {
        mask[k] = 1;
        union++;
        break;
      }
  }
  // Merge positions into regions (gap unchanged bytes allowed inside a region).
  const spans: [number, number][] = [];
  let s = -1;
  let last = -1;
  for (let k = 0; k < len; k++) {
    if (!mask[k]) continue;
    if (s >= 0 && k - last <= gap + 1) last = k;
    else {
      if (s >= 0) spans.push([s, last]);
      s = k;
      last = k;
    }
  }
  if (s >= 0) spans.push([s, last]);
  const regions: MultiRegion[] = spans.slice(0, maxRegions).map(([a, b]) => {
    const length = b - a + 1;
    const z = zoneOf(a, length, profile);
    const take = Math.min(length, MAX_VALUE_BYTES);
    const values = files.map((f) => toHex(f.data.subarray(a, a + take)));
    const differing: number[] = [];
    for (let i = 1; i < n; i++) {
      const d = files[i]!.data;
      for (let k = a; k <= b; k++)
        if (d[k] !== base.data[k]) {
          differing.push(i);
          break;
        }
    }
    return { offset: a, length, zone: z.zone, zoneLabel: z.label, values, differing };
  });
  return {
    files: info,
    allSameSize,
    matrix,
    regionCount: spans.length,
    regions,
    unionBytes: union,
    unionPercent: len ? (union / len) * 100 : 0,
    classified: !!profile,
  };
}

/** Plain-text report for a multi-file comparison. */
export function multiComparisonReport(m: MultiComparison): string {
  const L: string[] = [];
  const letter = (i: number) => String.fromCharCode(65 + i);
  L.push("ECU Master Lab — تقرير مقارنة متعددة الملفات");
  L.push("=".repeat(50));
  m.files.forEach((f, i) => {
    L.push(`الملف ${letter(i)}: ${f.name}`);
    L.push(`  SHA-256: ${f.sha256}`);
    L.push(`  الحجم: ${f.sizeBytes.toLocaleString("en")} بايت`);
    if (f.identifiers.length) L.push(`  المعرّفات (من المحتوى): ${f.identifiers.join(" ، ")}`);
  });
  L.push("");
  L.push("مصفوفة البايتات المختلفة بين كل زوج (-1 = حجمان مختلفان):");
  m.matrix.forEach((row, i) => L.push(`  ${letter(i)}: ${row.join("\t")}`));
  L.push("");
  if (!m.allSameSize) {
    L.push("الأحجام مختلفة — لا تُجرى مقارنة بالإزاحة.");
    return L.join("\n");
  }
  L.push(
    `البايتات المختلفة عن الملف A (اتحاد): ${m.unionBytes.toLocaleString("en")} (${m.unionPercent.toFixed(4)}%)`,
  );
  L.push(`عدد المناطق: ${m.regionCount}${m.classified ? "" : " — غير مصنّفة (لا يوجد ملف قواعد)"}`);
  L.push("");
  L.push(["الإزاحة", "الطول", "المنطقة", ...m.files.map((_, i) => letter(i) + "(hex)")].join("\t"));
  for (const r of m.regions)
    L.push(
      [
        "0x" + r.offset.toString(16).toUpperCase(),
        String(r.length),
        r.zoneLabel,
        ...r.values.map((v) => v.slice(0, 48)),
      ].join("\t"),
    );
  if (m.regionCount > m.regions.length)
    L.push(`… و${m.regionCount - m.regions.length} منطقة أخرى غير معروضة`);
  L.push("");
  L.push(`تاريخ التقرير: ${new Date().toISOString()}`);
  L.push(
    "ملاحظة: هذا تقرير فروقات بايتية فقط؛ لا يثبت توافقاً ولا سلامة معايرة ولا يفسّر وظيفة أي منطقة.",
  );
  return L.join("\n");
}

/** Compact record suitable for persisting in the library (no raw file bytes). */
export function toSavedComparison(
  m: MultiComparison,
  id: string,
  note: string,
  cap = 500,
): SavedComparison {
  return {
    id,
    createdAt: new Date().toISOString(),
    note,
    files: m.files,
    matrix: m.matrix,
    regionCount: m.regionCount,
    classified: m.classified,
    allSameSize: m.allSameSize,
    unionBytes: m.unionBytes,
    unionPercent: m.unionPercent,
    regions: m.regions.slice(0, cap).map((r) => ({
      offset: r.offset,
      length: r.length,
      zone: r.zone,
      zoneLabel: r.zoneLabel,
      values: r.values.map((v) => v.slice(0, 128)),
      differing: r.differing,
    })),
  };
}

/**
 * Rebuilds a displayable comparison from a saved record — no file bytes needed. Fields missing from
 * records saved by older versions are derived from what was stored (sizes, stored hex) or marked
 * unavailable (-1); nothing is invented.
 */
export function fromSavedComparison(c: SavedComparison): MultiComparison {
  const allSameSize =
    c.allSameSize ??
    (c.regionCount >= 0 && c.files.every((f) => f.sizeBytes === c.files[0]?.sizeBytes));
  return {
    files: c.files.map((f) => ({ ...f, identifiers: [...f.identifiers] })),
    allSameSize,
    matrix: c.matrix.map((r) => [...r]),
    regionCount: c.regionCount,
    classified: c.classified,
    unionBytes: c.unionBytes ?? -1,
    unionPercent: c.unionPercent ?? -1,
    regions: c.regions.map((r) => ({
      offset: r.offset,
      length: r.length,
      zone: r.zone ?? "unknown",
      zoneLabel: r.zoneLabel,
      values: [...r.values],
      differing: r.differing ?? r.values.flatMap((v, i) => (i > 0 && v !== r.values[0] ? [i] : [])),
    })),
  };
}
