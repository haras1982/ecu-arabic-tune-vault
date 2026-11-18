import { describe, expect, it } from "vitest";
import {
  analyzeBinary,
  applyDiff,
  buildTestBinary,
  compareBinaries,
  compareToReference,
  computeDiff,
  matchAnalysis,
  modificationPolicy,
  evaluateTransfer,
  processingReadiness,
  sha256Hex,
  validateBinFile,
} from "@/services/ecuProcessingEngine";
import {
  ecuStorageService,
  flagLegacySamples,
  seedDatabase,
  type EcuDatabase,
} from "@/services/ecuStorageService";
import type { BinFileMeta, SoftwareRecord } from "@/services/ecuTypes";

const db = seedDatabase();
const has = () => true;
const KB = 1024;
const SW = "1037542891";

const meta = async (name: string, data: Uint8Array): Promise<BinFileMeta> => ({
  fileName: name,
  sizeBytes: data.length,
  sha256: await sha256Hex(data),
  uploadedAt: "2026-01-01T00:00:00.000Z",
  hasData: true,
});

/** A record built from real (synthetic) bytes, with real SHA-256 values. */
async function realRecord(tag = "Stage 1") {
  const original = buildTestBinary("EDC17C57", SW, 64 * KB);
  const modified = buildTestBinary("EDC17C57", SW, 64 * KB, 0xaa);
  const rec: SoftwareRecord = {
    id: "sw-real",
    softwareNumber: SW,
    ecuTypeId: "ecu-1",
    notes: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    original: { ...(await meta("ori.bin", original)), immutable: true },
    modified: { ...(await meta("mod.bin", modified)), tag },
  };
  const ecu = db.ecuTypes.find((e) => e.id === "ecu-1")!;
  return { original, modified, rec, ecu };
}

describe("seed data", () => {
  it("contains no invented software records or operation logs", () => {
    expect(db.software).toHaveLength(0);
    expect(db.logs).toHaveLength(0);
    expect(db.ecuTypes.some((e) => e.code === "EDC16C39")).toBe(true);
  });
  it("flags legacy demo records as samples without deleting anything", () => {
    const legacy: EcuDatabase = {
      ecuTypes: db.ecuTypes,
      software: [
        {
          id: "sw-1",
          softwareNumber: SW,
          ecuTypeId: "ecu-1",
          notes: "",
          createdAt: "",
          original: {
            fileName: "a",
            sizeBytes: 1,
            sha256: "9f2c1b7a4e5d8c3f0a6b1e2d7c9f4a8b3e5d1c0f7a2b6e9d4c8f1a3b5e7d9c2f",
            uploadedAt: "",
            hasData: false,
            immutable: true,
          },
          modified: null,
        },
        {
          id: "sw-1x",
          softwareNumber: "1",
          ecuTypeId: "ecu-1",
          notes: "",
          createdAt: "",
          original: null,
          modified: null,
        },
      ],
      profiles: [],
      audit: [],
      comparisons: [],
      logs: [
        {
          id: "log-1",
          fileName: "golf7_read.bin",
          sizeBytes: 1,
          softwareNumber: null,
          ecuCode: null,
          result: "success",
          reason: "",
          createdAt: "",
          outputFileName: null,
          outputBlobKey: null,
        },
      ],
    };
    const out = flagLegacySamples(legacy);
    expect(out.software).toHaveLength(2);
    expect(out.software[0]?.sample).toBe(true);
    expect(out.software[1]?.sample).toBeUndefined();
    expect(out.logs[0]?.sample).toBe(true);
  });
});

describe("ECU matching rules", () => {
  it("A: identical bytes to the reference original + ECU + size + modified data", async () => {
    const { original, rec } = await realRecord();
    const a = await analyzeBinary("x.bin", original, db.ecuTypes);
    expect(matchAnalysis(a, [rec], db.ecuTypes, has).kind).toBe("A");
  });
  it("S: same Software number, ECU and size but different content is only a CANDIDATE (not A)", async () => {
    const { original, rec } = await realRecord();
    const other = new Uint8Array(original);
    other[0x2000] = 0x12;
    const a = await analyzeBinary("x.bin", other, db.ecuTypes);
    expect(matchAnalysis(a, [rec], db.ecuTypes, has).kind).toBe("S");
  });
  it("C: size mismatch rejects even with matching software number", async () => {
    const { rec } = await realRecord();
    const a = await analyzeBinary("x.bin", buildTestBinary("EDC17C57", SW, 32 * KB), db.ecuTypes);
    expect(matchAnalysis(a, [rec], db.ecuTypes, has).kind).toBe("C");
  });
  it("C: ECU type mismatch rejects", async () => {
    const { rec } = await realRecord();
    const a = await analyzeBinary("x.bin", buildTestBinary("SID807EVO", SW, 64 * KB), db.ecuTypes);
    expect(matchAnalysis(a, [rec], db.ecuTypes, has).kind).toBe("C");
  });
  it("C: no modified binary data means no success", async () => {
    const { original, rec } = await realRecord();
    const a = await analyzeBinary("x.bin", original, db.ecuTypes);
    expect(matchAnalysis(a, [rec], db.ecuTypes, () => false).kind).toBe("C");
  });
  it("B: unknown software number", async () => {
    const { rec } = await realRecord();
    const a = await analyzeBinary(
      "x.bin",
      buildTestBinary("EDC17C57", "1037999999", 64 * KB),
      db.ecuTypes,
    );
    expect(matchAnalysis(a, [rec], db.ecuTypes, has).kind).toBe("B");
  });
});

const REAL_NAME = "TC1793_10SW0196141200G00I-20260711-122130.bin";

describe("BIN upload validation (no MIME reliance)", () => {
  it("accepts the user's real file name", () =>
    expect(validateBinFile(REAL_NAME, 4096 * KB).ok).toBe(true));
  it("is case-insensitive and trims", () =>
    expect(validateBinFile("  DUMP.BIN ", 10).ok).toBe(true));
  it("accepts names with DTC notes after .bin", () =>
    expect(validateBinFile("TC1793_10SW0196141200G00I.bin - dtc p24c6 p24c7", 4096 * KB).ok).toBe(
      true,
    ));
  it("accepts extension-less Android picks", () =>
    expect(validateBinFile("document_1234", 10).ok).toBe(true));
  it("rejects other extensions and empty files", () => {
    expect(validateBinFile("photo.jpg", 10).ok).toBe(false);
    expect(validateBinFile("a.bin", 0).ok).toBe(false);
  });
});

describe("TC1793 / 10SW detection", () => {
  const dump = () => {
    const d = new Uint8Array(4096 * KB).fill(0xff);
    d.set(new TextEncoder().encode("\0EDC17C57\0x10SW0196141200G00IABC\0"), 0x40000);
    return d;
  };
  const rec: SoftwareRecord = {
    id: "t",
    softwareNumber: "10SW019614",
    ecuTypeId: "ecu-1",
    original: null,
    modified: {
      fileName: "m.bin",
      sizeBytes: 4096 * KB,
      sha256: "",
      uploadedAt: "",
      hasData: true,
      tag: "Stage 1",
    },
    notes: "",
    createdAt: "",
  };
  it("extracts 10SW number glued to suffix from content and filename; MCU from filename is only a hint", async () => {
    const a = await analyzeBinary(REAL_NAME, dump(), db.ecuTypes);
    expect(a.detectedSoftwareNumbers).toContain("10SW019614");
    expect(a.fileNameSoftwareNumbers).toContain("10SW019614");
    expect(a.fileNameMcus).toContain("TC1793");
    expect(a.detectedMcus).not.toContain("TC1793"); // not present in content
  });
  it("detects TC1793 from the Bosch startup-block label in content", async () => {
    const d = dump();
    d.set(new TextEncoder().encode("\0ME(D)/EDC17 SB_V23.00.01/1793\0"), 0x1fe40);
    const a = await analyzeBinary("x.bin", d, db.ecuTypes);
    expect(a.detectedMcus).toContain("TC1793");
  });
  it("SW number alone is not compatibility: wrong size is rejected", async () => {
    const a = await analyzeBinary(REAL_NAME, dump().slice(0, 2048 * KB), db.ecuTypes);
    expect(matchAnalysis(a, [rec], db.ecuTypes, has).kind).toBe("C");
  });
  it("SW + ECU + size without a reference original is still rejected", async () => {
    const a = await analyzeBinary(REAL_NAME, dump(), db.ecuTypes);
    expect(matchAnalysis(a, [rec], db.ecuTypes, has).kind).toBe("C");
  });
});

describe("binary diff", () => {
  it("gap=0 keeps a contiguous changed run as ONE region", () => {
    const ori = new Uint8Array(64);
    const mod = new Uint8Array(ori);
    mod.fill(7, 10, 20);
    mod[30] = 1;
    const r = computeDiff(ori, mod, 0);
    expect(r.map((x) => [x.offset, x.original.length])).toEqual([
      [10, 10],
      [30, 1],
    ]);
  });
  it("gap merges changes separated by at most `gap` unchanged bytes", () => {
    const ori = new Uint8Array(64);
    const mod = new Uint8Array(ori);
    mod[10] = 1;
    mod[13] = 1;
    mod[30] = 1;
    expect(computeDiff(ori, mod, 2).length).toBe(2);
    expect(computeDiff(ori, mod, 1).length).toBe(3);
  });
  it("compareBinaries v2 counts real differing bytes", async () => {
    const ori = new Uint8Array(256);
    const mod = new Uint8Array(ori);
    mod.fill(9, 16, 48);
    const c = await compareBinaries(ori, mod);
    expect(c.version).toBe(2);
    expect(c.bytesChanged).toBe(32);
    expect(c.regions).toHaveLength(1);
    expect(c.regions[0]?.modifiedHex.startsWith("0909")).toBe(true);
  });
  it("compareToReference reports differences and size mismatch honestly", async () => {
    const ref = new Uint8Array(128);
    const inp = new Uint8Array(ref);
    inp[5] = 1;
    inp[6] = 1;
    inp[100] = 2;
    const d = await compareToReference(inp, ref);
    expect(d).toMatchObject({
      sameSize: true,
      bytesDiffering: 3,
      regionCount: 2,
      firstOffsets: [5, 100],
    });
    const d2 = await compareToReference(new Uint8Array(64), ref);
    expect(d2).toMatchObject({ sameSize: false, bytesDiffering: null });
  });
  it("applyDiff patches only original→modified regions and never mutates the input", async () => {
    const ori = new Uint8Array(1024).fill(1);
    const mod = new Uint8Array(ori);
    mod[100] = 9;
    mod[101] = 9;
    mod[700] = 5;
    const input = new Uint8Array(ori);
    input[900] = 7;
    const r = await applyDiff(input, computeDiff(ori, mod));
    expect(r.regions).toBe(2);
    expect(r.bytesChanged).toBe(3);
    expect(r.data[100]).toBe(9);
    expect(r.data[700]).toBe(5);
    expect(r.data[900]).toBe(7);
    expect(input[100]).toBe(1);
  });
  it("applyDiff refuses when the input doesn't hold original bytes in a patched region", async () => {
    const ori = new Uint8Array(64);
    const mod = new Uint8Array(ori);
    mod[10] = 1;
    const input = new Uint8Array(ori);
    input[10] = 3;
    await expect(applyDiff(input, computeDiff(ori, mod))).rejects.toThrow();
  });
});

describe("processing is fail-closed without rules", () => {
  it("no processing profile: refuses even on an exact match", async () => {
    const { original, modified, rec, ecu } = await realRecord();
    expect(processingReadiness(rec, ecu, [])).toMatch(/قواعد/);
    const d = await evaluateTransfer(new Uint8Array(original), original, modified, rec, ecu, []);
    expect(d.allowed).toBe(false);
    expect(d.output).toBeUndefined();
    expect(d.checks.find((c) => c.id === "profile")?.status).toBe("fail");
  });
  it.each(["DPF + EGR Off", "AdBlue Off", "DTC delete", "Lambda off", "إلغاء الانبعاثات"])(
    "blocks emissions/safety/diagnostic tag: %s",
    async (tag) => {
      expect(modificationPolicy(tag).allowed).toBe(false);
      const { original, modified, rec, ecu } = await realRecord(tag);
      const d = await evaluateTransfer(new Uint8Array(original), original, modified, rec, ecu, []);
      expect(d.checks.find((c) => c.id === "policy")?.status).toBe("fail");
    },
  );
  it("allows ordinary labels at policy level", () => {
    for (const ok of ["Stage 1", "Stage 2", "Calibration review", "Power +20hp", "Offset fix"])
      expect(modificationPolicy(ok).allowed).toBe(true);
  });
  it.each([
    "off999",
    "EGR-OFF",
    "DTC_P24C6_P24C7",
    "P24C6",
    "TC1793_10SW0196141200G00I.bin - DTC P24C6 P24C7",
    "FAP removal",
    "PM sensor particulate",
    "NOx",
    "swirl flaps",
  ])("blocks real-world file-name style tag: %s", (tag) => {
    expect(modificationPolicy(tag).allowed).toBe(false);
  });
});

describe("storage", () => {
  it("original binaries are write-once", () => {
    ecuStorageService.putBlob("t-imm:original", new Uint8Array([1, 2, 3]));
    expect(() => ecuStorageService.putBlob("t-imm:original", new Uint8Array([9]))).toThrow();
    expect(Array.from(ecuStorageService.getBlob("t-imm:original")!)).toEqual([1, 2, 3]);
  });
  it("getBlob returns a copy, so callers cannot mutate stored originals", () => {
    ecuStorageService.putBlob("t-copy:original", new Uint8Array([4, 5]));
    const b = ecuStorageService.getBlob("t-copy:original")!;
    b[0] = 99;
    expect(ecuStorageService.getBlob("t-copy:original")![0]).toBe(4);
  });
  it("withBlobAvailability only changes hasData flags", () => {
    ecuStorageService.putBlob("sw-av:original", new Uint8Array([1]));
    const d: EcuDatabase = {
      ecuTypes: [],
      logs: [],
      profiles: [],
      audit: [],
      comparisons: [],
      software: [
        {
          id: "sw-av",
          softwareNumber: "x",
          ecuTypeId: "e",
          notes: "n",
          createdAt: "c",
          original: {
            fileName: "f",
            sizeBytes: 1,
            sha256: "s",
            uploadedAt: "u",
            hasData: false,
            immutable: true,
          },
          modified: {
            fileName: "g",
            sizeBytes: 1,
            sha256: "t",
            uploadedAt: "u",
            hasData: true,
            tag: "T",
          },
        },
      ],
    };
    const out = ecuStorageService.withBlobAvailability(d).software[0]!;
    expect(out.original?.hasData).toBe(true);
    expect(out.modified?.hasData).toBe(false);
    expect(out.notes).toBe("n");
    expect(out.original?.sha256).toBe("s");
  });
});
