/**
 * File comparison (distinct from compatibility). Pure byte analysis with region classification.
 * Classifies each differing region against a processing profile's regions WHEN one is supplied —
 * otherwise regions are reported as "unknown" rather than guessed.
 */
import type { ByteRange, ProcessingProfile } from "./ecuTypes";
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

function zoneOf(offset: number, length: number, profile?: ProcessingProfile): { zone: RegionZone; label: string } {
  if (!profile) return { zone: "unknown", label: "غير مصنّف (لا يوجد ملف قواعد)" };
  const mid = offset + Math.floor(length / 2);
  if (inRanges(mid, profile.identityRegions)) return { zone: "identity", label: "منطقة هوية" };
  if (inRanges(mid, profile.calibrationRegions)) return { zone: "calibration", label: "منطقة معايرة" };
  // also check endpoints
  if (inRanges(offset, profile.identityRegions)) return { zone: "identity", label: "منطقة هوية" };
  if (inRanges(offset, profile.calibrationRegions)) return { zone: "calibration", label: "منطقة معايرة" };
  return { zone: "unknown", label: "منطقة غير معرّفة" };
}

/** Compare two files; gap merges changes separated by at most `gap` unchanged bytes. */
export async function comparePair(a: { name: string; data: Uint8Array }, b: { name: string; data: Uint8Array }, profile?: ProcessingProfile, gap = 15, maxRegions = 5000): Promise<PairComparison> {
  const [aSha, bSha] = await Promise.all([sha256Hex(a.data), sha256Hex(b.data)]);
  const sameSize = a.data.length === b.data.length;
  if (!sameSize) {
    return { aName: a.name, bName: b.name, aSha, bSha, sizeA: a.data.length, sizeB: b.data.length, sameSize: false, bytesDiffering: -1, diffPercent: -1, regionCount: -1, regions: [], classified: !!profile };
  }
  let differing = 0;
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) differing++;
  const raw = computeDiff(a.data, b.data, gap);
  const regions: CompareRegion[] = raw.slice(0, maxRegions).map((r) => {
    const z = zoneOf(r.offset, r.original.length, profile);
    return { offset: r.offset, length: r.original.length, zone: z.zone, zoneLabel: z.label, aHex: toHex(r.original), bHex: toHex(r.modified) };
  });
  return {
    aName: a.name, bName: b.name, aSha, bSha, sizeA: a.data.length, sizeB: b.data.length, sameSize: true,
    bytesDiffering: differing, diffPercent: a.data.length ? (differing / a.data.length) * 100 : 0,
    regionCount: raw.length, regions, classified: !!profile,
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
  if (!c.sameSize) { L.push("الحجمان مختلفان — لا تُجرى مقارنة بالإزاحة."); return L.join("\n"); }
  L.push(`بايتات مختلفة: ${c.bytesDiffering.toLocaleString("en")} (${c.diffPercent.toFixed(4)}%)`);
  L.push(`عدد المناطق: ${c.regionCount}${c.classified ? "" : " — غير مصنّفة (لا يوجد ملف قواعد)"}`);
  L.push("");
  L.push("الإزاحة\tالطول\tالمنطقة\tA(hex)\tB(hex)");
  for (const r of c.regions) L.push(`0x${r.offset.toString(16).toUpperCase()}\t${r.length}\t${r.zoneLabel}\t${r.aHex.slice(0, 48)}\t${r.bHex.slice(0, 48)}`);
  if (c.regionCount > c.regions.length) L.push(`… و${c.regionCount - c.regions.length} منطقة أخرى غير معروضة`);
  L.push("");
  L.push(`تاريخ التقرير: ${new Date().toISOString()}`);
  L.push("ملاحظة: هذا تقرير فروقات بايتية فقط؛ لا يثبت توافقاً ولا سلامة معايرة.");
  return L.join("\n");
}
