import { describe, expect, it } from "vitest";
import { comparePair, comparisonReport } from "@/services/ecuCompare";
import type { ProcessingProfile } from "@/services/ecuTypes";

const mk = (size: number, muts: Record<number, number> = {}) => {
  const d = new Uint8Array(size);
  for (const [k, v] of Object.entries(muts)) d[+k] = v;
  return d;
};

describe("file comparison (byte-level, not a compatibility verdict)", () => {
  it("counts differing bytes, regions, and percentage", async () => {
    const a = mk(1000);
    const b = mk(1000, { 100: 1, 101: 1, 500: 2 });
    const c = await comparePair({ name: "a", data: a }, { name: "b", data: b });
    expect(c.sameSize).toBe(true);
    expect(c.bytesDiffering).toBe(3);
    expect(c.regionCount).toBe(2);
    expect(c.diffPercent).toBeCloseTo(0.3, 5);
  });

  it("reports size mismatch without inventing offsets", async () => {
    const c = await comparePair({ name: "a", data: mk(100) }, { name: "b", data: mk(200) });
    expect(c.sameSize).toBe(false);
    expect(c.bytesDiffering).toBe(-1);
    expect(c.regions).toHaveLength(0);
  });

  it("leaves regions 'unknown' when no profile is supplied", async () => {
    const c = await comparePair(
      { name: "a", data: mk(64, { 10: 1 }) },
      { name: "b", data: mk(64, { 10: 2 }) },
    );
    expect(c.classified).toBe(false);
    expect(c.regions[0]?.zone).toBe("unknown");
  });

  it("classifies regions into identity/calibration when a profile is supplied", async () => {
    const prof: ProcessingProfile = {
      id: "p",
      name: "t",
      ecuTypeId: "e",
      softwareNumbers: ["x"],
      source: "doc",
      calibrationRegions: [{ id: "c", label: "map", start: 0x40, end: 0x60 }],
      identityRegions: [{ id: "i", label: "id", start: 0x10, end: 0x20 }],
      checksumRules: [],
      notes: "",
      createdAt: "",
      updatedAt: "",
    };
    const a = mk(0x100);
    const b = mk(0x100, { 0x12: 1, 0x48: 9, 0x80: 7 });
    const c = await comparePair({ name: "a", data: a }, { name: "b", data: b }, prof, 0);
    expect(c.classified).toBe(true);
    const byOffset = Object.fromEntries(c.regions.map((r) => [r.offset, r.zone]));
    expect(byOffset[0x12]).toBe("identity");
    expect(byOffset[0x48]).toBe("calibration");
    expect(byOffset[0x80]).toBe("unknown");
  });

  it("report mentions it is byte-only and names both SHA-256", async () => {
    const c = await comparePair(
      { name: "a.bin", data: mk(16, { 1: 1 }) },
      { name: "b.bin", data: mk(16, { 1: 2 }) },
    );
    const txt = comparisonReport(c);
    expect(txt).toContain(c.aSha);
    expect(txt).toContain(c.bSha);
    expect(txt).toMatch(/لا يثبت توافق/);
  });
});
