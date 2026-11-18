/**
 * Multi-file comparison, address lookup and evidence-driven compatibility levels.
 * All fixtures are SYNTHETIC: they exercise the logic and prove nothing about real vehicle files.
 */
import { describe, expect, it } from "vitest";
import {
  compareMany,
  fromSavedComparison,
  toSavedComparison,
  multiComparisonReport,
} from "@/services/ecuCompare";
import { locateRegion, parseAddress } from "@/components/ecu/HexDiff";
import { evaluateCompatibility, type CompatInput } from "@/services/ecuCompatibility";
import { seedDatabase } from "@/services/ecuStorageService";
import { sha256Hex } from "@/services/ecuProcessingEngine";
import { sanitizeIdentityFields } from "@/routes/profiles";
import { writeStoredChecksum } from "@/services/ecuChecksum";
import type { ChecksumRule, ProcessingProfile, SoftwareRecord } from "@/services/ecuTypes";

const SIZE = 64 * 1024;
const enc = (s: string) => new TextEncoder().encode(s);
const ecu = seedDatabase().ecuTypes.find((e) => e.code === "EDC17C57")!;

function synth(sw = "10SW019614", extra?: (d: Uint8Array) => void): Uint8Array {
  const d = new Uint8Array(SIZE).fill(0xff);
  d.set(enc(`\0EDC17_C57\0SW:${sw}\0${sw}\0`), 0x100);
  d.set(enc("\0ME(D)/EDC17 SB_V23.00.01/1793\0"), 0x400);
  extra?.(d);
  return d;
}

describe("compareMany (2+ files)", () => {
  it("builds a pairwise matrix and the union of regions against file A", async () => {
    const a = synth();
    const b = synth("10SW019614", (d) => d.fill(0x11, 0x5000, 0x5004));
    const c = synth("10SW019614", (d) => {
      d.fill(0x22, 0x5000, 0x5002);
      d.fill(0x33, 0x9000, 0x9008);
    });
    const m = await compareMany([
      { name: "a.bin", data: a },
      { name: "b.bin", data: b },
      { name: "c.bin", data: c },
    ]);
    expect(m.allSameSize).toBe(true);
    expect(m.matrix[0]![1]).toBe(4);
    expect(m.matrix[0]![2]).toBe(10);
    expect(m.matrix[1]![2]).toBe(m.matrix[2]![1]);
    expect(m.regionCount).toBe(2);
    expect(m.regions[0]!.offset).toBe(0x5000);
    expect(m.regions[0]!.differing).toEqual([1, 2]);
    expect(m.regions[1]!.differing).toEqual([2]);
    expect(m.regions[0]!.values).toHaveLength(3);
    expect(m.classified).toBe(false);
    expect(m.regions[0]!.zone).toBe("unknown");
  });

  it("same name and size but different content is detected by content, not by name", async () => {
    const a = synth();
    const b = synth("10SW019614", (d) => (d[0x7000] = 1));
    const m = await compareMany([
      { name: "same.bin", data: a },
      { name: "same.bin", data: b },
    ]);
    expect(m.files[0]!.sha256).not.toBe(m.files[1]!.sha256);
    expect(m.matrix[0]![1]).toBe(1);
  });

  it("different sizes: no offset comparison, matrix shows -1", async () => {
    const m = await compareMany([
      { name: "a", data: synth() },
      { name: "b", data: new Uint8Array(SIZE / 2) },
    ]);
    expect(m.allSameSize).toBe(false);
    expect(m.matrix[0]![1]).toBe(-1);
    expect(m.regions).toEqual([]);
  });

  it("never mutates its inputs and rejects a single file", async () => {
    const a = synth();
    const b = synth("10SW019614", (d) => (d[9] = 7));
    const before = [await sha256Hex(a), await sha256Hex(b)];
    await compareMany([
      { name: "a", data: a },
      { name: "b", data: b },
    ]);
    expect([await sha256Hex(a), await sha256Hex(b)]).toEqual(before);
    await expect(compareMany([{ name: "a", data: a }])).rejects.toThrow();
  });

  it("report and saved summary contain SHA-256 and no raw bytes", async () => {
    const m = await compareMany([
      { name: "a", data: synth() },
      { name: "b", data: synth("10SW019614", (d) => (d[0x6000] = 9)) },
    ]);
    expect(multiComparisonReport(m)).toContain(m.files[0]!.sha256);
    const saved = toSavedComparison(m, "x", "ملاحظة");
    expect(saved.files[1]!.sha256).toBe(m.files[1]!.sha256);
    expect(JSON.stringify(saved)).not.toContain("data");
    expect(saved.regions).toHaveLength(1);
  });
});

describe("saved comparison restore (regression: saved card could not be opened)", () => {
  const three = async () =>
    compareMany([
      { name: "a.bin", data: synth() },
      { name: "b.bin", data: synth("10SW019614", (d) => d.fill(0x11, 0x5000, 0x5004)) },
      {
        name: "c.bin",
        data: synth("10SW019614", (d) => {
          d.fill(0x22, 0x5000, 0x5002);
          d.fill(0x33, 0x9000, 0x9008);
        }),
      },
    ]);
  it("round-trips files, SHA-256, matrix, union stats and hex regions", async () => {
    const m = await three();
    const saved = JSON.parse(JSON.stringify(toSavedComparison(m, "id1", "n")));
    const r = fromSavedComparison(saved);
    expect(r.files.map((f) => f.sha256)).toEqual(m.files.map((f) => f.sha256));
    expect(r.files.map((f) => f.name)).toEqual(["a.bin", "b.bin", "c.bin"]);
    expect(r.matrix).toEqual(m.matrix);
    expect(r.unionBytes).toBe(m.unionBytes);
    expect(r.unionPercent).toBe(m.unionPercent);
    expect(r.allSameSize).toBe(true);
    expect(r.regionCount).toBe(2);
    expect(r.regions).toEqual(m.regions);
  });
  it("restores a record saved by the previous version (no zone/differing/union) without inventing values", async () => {
    const m = await three();
    const legacy = {
      id: "old",
      createdAt: "2026-11-18T00:00:00.000Z",
      note: "",
      files: m.files,
      matrix: m.matrix,
      regionCount: m.regionCount,
      classified: false,
      regions: m.regions.map((x) => ({
        offset: x.offset,
        length: x.length,
        zoneLabel: x.zoneLabel,
        values: x.values,
      })),
    };
    const r = fromSavedComparison(legacy);
    expect(r.allSameSize).toBe(true);
    expect(r.unionBytes).toBe(-1);
    expect(r.unionPercent).toBe(-1);
    expect(r.regions.map((x) => x.differing)).toEqual(m.regions.map((x) => x.differing));
    expect(r.regions.every((x) => x.zone === "unknown")).toBe(true);
  });
});

describe("go-to-address helpers", () => {
  it("parses hex addresses strictly", () => {
    expect(parseAddress("0x2045AA")).toBe(0x2045aa);
    expect(parseAddress("ff")).toBe(255);
    expect(parseAddress("zz")).toBeNull();
    expect(parseAddress("")).toBeNull();
    expect(parseAddress("0x123456789")).toBeNull();
  });
  it("finds the containing region, else the next one, else -1", () => {
    const r = [
      { offset: 0x10, length: 4 },
      { offset: 0x100, length: 8 },
    ];
    expect(locateRegion(r, 0x12)).toBe(0);
    expect(locateRegion(r, 0x50)).toBe(1);
    expect(locateRegion(r, 0x200)).toBe(-1);
  });
});

describe("identity-field sanitizing", () => {
  it("drops fields without a documented source or with invalid ranges", () => {
    const ok = {
      kind: "hardware",
      label: "HW",
      offset: 16,
      length: 4,
      encoding: "ascii",
      source: "doc",
    };
    expect(sanitizeIdentityFields([ok])).toHaveLength(1);
    expect(sanitizeIdentityFields([{ ...ok, source: "  " }])).toHaveLength(0);
    expect(sanitizeIdentityFields([{ ...ok, length: 0 }])).toHaveLength(0);
    expect(sanitizeIdentityFields([{ ...ok, kind: "software" }])).toHaveLength(0);
  });
});

/* ---- evidence-driven levels ---- */
const rule: ChecksumRule = {
  id: "k",
  label: "crc",
  algorithm: "crc32",
  ranges: [{ start: 0, end: 0x3000 }],
  storeOffset: 0x3000,
  storeEndian: "be",
  complement: "none",
};
const profile = (idFields: ProcessingProfile["identityFields"]): ProcessingProfile => ({
  id: "p",
  name: "synthetic",
  ecuTypeId: ecu.id,
  softwareNumbers: ["10SW019614"],
  source: "synthetic doc",
  calibrationRegions: [{ id: "c", label: "map", start: 0x4000, end: 0x5000 }],
  identityRegions: [],
  checksumRules: [rule],
  ...(idFields ? { identityFields: idFields } : {}),
  notes: "",
  createdAt: "",
  updatedAt: "",
});
const hw = {
  id: "h",
  kind: "hardware" as const,
  label: "HW",
  offset: 0x800,
  length: 6,
  encoding: "ascii" as const,
  source: "doc",
};
const cal = {
  id: "c",
  kind: "calibration" as const,
  label: "CAL",
  offset: 0x900,
  length: 6,
  encoding: "ascii" as const,
  source: "doc",
};

function fileWith(hwv: string, calv: string, sumOk = true): Uint8Array {
  const d = synth();
  d.set(enc(hwv), 0x800);
  d.set(enc(calv), 0x900);
  writeStoredChecksum(rule, d, 0);
  if (sumOk) {
    // compute and store the true value
    writeStoredChecksum(rule, d, computeFor(d));
  }
  return d;
}
import { computeChecksum } from "@/services/ecuChecksum";
const computeFor = (d: Uint8Array) => computeChecksum(rule, d);

async function input(
  inp: Uint8Array,
  ref: Uint8Array,
  prof: ProcessingProfile,
): Promise<CompatInput> {
  const rec: SoftwareRecord = {
    id: "r",
    softwareNumber: "10SW019614",
    ecuTypeId: ecu.id,
    notes: "",
    createdAt: "",
    original: {
      fileName: "ref.bin",
      sizeBytes: SIZE,
      sha256: await sha256Hex(ref),
      uploadedAt: "",
      hasData: true,
      immutable: true,
    },
    modified: null,
  };
  return {
    input: inp,
    inputName: "new.bin",
    reference: ref,
    referenceMeta: rec.original,
    record: rec,
    ecu,
    profiles: [prof],
    intentTag: "inspection",
  };
}
const st = (r: ReturnType<typeof evaluateCompatibility>, id: string) =>
  r.levels.find((l) => l.id === id)?.status;

describe("compatibility levels driven by documented evidence (synthetic)", () => {
  it("full evidence → 'compatible' is reachable, and only then", async () => {
    const ref = fileWith("HW0001", "CAL001");
    const r = evaluateCompatibility(
      await input(fileWith("HW0001", "CAL001"), ref, profile([hw, cal])),
    );
    expect(st(r, "hardware")).toBe("pass");
    expect(st(r, "calibration")).toBe("pass");
    expect(st(r, "checksum")).toBe("pass");
    expect(r.verdict).toBe("compatible");
  });
  it("different hardware ID at the documented location → rejected", async () => {
    const ref = fileWith("HW0001", "CAL001");
    const r = evaluateCompatibility(
      await input(fileWith("HW0002", "CAL001"), ref, profile([hw, cal])),
    );
    expect(st(r, "hardware")).toBe("fail");
    expect(r.verdict).toBe("rejected");
  });
  it("different calibration ID → rejected", async () => {
    const ref = fileWith("HW0001", "CAL001");
    const r = evaluateCompatibility(
      await input(fileWith("HW0001", "CAL999"), ref, profile([hw, cal])),
    );
    expect(st(r, "calibration")).toBe("fail");
    expect(r.verdict).toBe("rejected");
  });
  it("no documented ID locations → both stay unknown → conditional, never compatible", async () => {
    const ref = fileWith("HW0001", "CAL001");
    const r = evaluateCompatibility(
      await input(fileWith("HW0001", "CAL001"), ref, profile(undefined)),
    );
    expect(st(r, "hardware")).toBe("unknown");
    expect(r.verdict).toBe("conditional");
  });
  it("new file whose stored checksum is wrong → rejected", async () => {
    const ref = fileWith("HW0001", "CAL001");
    const bad = fileWith("HW0001", "CAL001", false);
    const r = evaluateCompatibility(await input(bad, ref, profile([hw, cal])));
    expect(st(r, "checksum")).toBe("fail");
    expect(r.verdict).toBe("rejected");
  });
  it("rule that does not reproduce the REFERENCE's stored value is rejected (algorithm unproven)", async () => {
    const ref = fileWith("HW0001", "CAL001", false);
    const r = evaluateCompatibility(
      await input(fileWith("HW0001", "CAL001"), ref, profile([hw, cal])),
    );
    expect(st(r, "checksum")).toBe("fail");
    expect(r.verdict).toBe("rejected");
  });
  it("emissions intent still rejects even with complete evidence", async () => {
    const ref = fileWith("HW0001", "CAL001");
    const x = await input(fileWith("HW0001", "CAL001"), ref, profile([hw, cal]));
    expect(evaluateCompatibility({ ...x, intentTag: "DPF off" }).verdict).toBe("rejected");
  });
});
