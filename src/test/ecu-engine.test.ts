import { describe, expect, it } from "vitest";
import { analyzeBinary, buildTestBinary, matchAnalysis } from "@/services/ecuProcessingEngine";
import { seedDatabase } from "@/services/ecuStorageService";

const db = seedDatabase();
const has = () => true;
const KB = 1024;

describe("ECU matching rules", () => {
  it("A: software + ECU + exact size match with modified data", async () => {
    const a = await analyzeBinary("x.bin", buildTestBinary("EDC17C57", "1037542891", 4096 * KB), db.ecuTypes);
    expect(matchAnalysis(a, db.software, db.ecuTypes, has).kind).toBe("A");
  });
  it("C: size mismatch rejects even with matching software number", async () => {
    const a = await analyzeBinary("x.bin", buildTestBinary("EDC17C57", "1037542891", 2048 * KB), db.ecuTypes);
    expect(matchAnalysis(a, db.software, db.ecuTypes, has).kind).toBe("C");
  });
  it("C: ECU type mismatch rejects", async () => {
    const a = await analyzeBinary("x.bin", buildTestBinary("SID807EVO", "1037542891", 4096 * KB), db.ecuTypes);
    expect(matchAnalysis(a, db.software, db.ecuTypes, has).kind).toBe("C");
  });
  it("C: no modified binary data means no success", async () => {
    const a = await analyzeBinary("x.bin", buildTestBinary("EDC17C57", "1037542891", 4096 * KB), db.ecuTypes);
    expect(matchAnalysis(a, db.software, db.ecuTypes, () => false).kind).toBe("C");
  });
  it("B: unknown software number", async () => {
    const a = await analyzeBinary("x.bin", buildTestBinary("EDC17C57", "1037999999", 4096 * KB), db.ecuTypes);
    expect(matchAnalysis(a, db.software, db.ecuTypes, has).kind).toBe("B");
  });
});

import { applyDiff, computeDiff, validateBinFile } from "@/services/ecuProcessingEngine";

const REAL_NAME = "TC1793_10SW0196141200G00I-20260711-122130.bin";

describe("BIN upload validation (no MIME reliance)", () => {
  it("accepts the user's real file name", () => expect(validateBinFile(REAL_NAME, 4096 * KB).ok).toBe(true));
  it("is case-insensitive and trims", () => expect(validateBinFile("  DUMP.BIN ", 10).ok).toBe(true));
  it("accepts names with DTC notes after .bin", () => expect(validateBinFile("TC1793_10SW0196141200G00I.bin - dtc p24c6 p24c7", 4096 * KB).ok).toBe(true));
  it("accepts extension-less Android picks", () => expect(validateBinFile("document_1234", 10).ok).toBe(true));
  it("rejects other extensions and empty files", () => {
    expect(validateBinFile("photo.jpg", 10).ok).toBe(false);
    expect(validateBinFile("a.bin", 0).ok).toBe(false);
  });
});

describe("TC1793 / 10SW detection", () => {
  // Bosch-style dump: SW number glued to version suffix, no word boundaries
  const dump = () => { const d = new Uint8Array(4096 * KB).fill(0xff); d.set(new TextEncoder().encode("\0EDC17C57\0x10SW0196141200G00IABC\0"), 0x40000); return d; };
  const rec = { id: "t", softwareNumber: "10SW019614", ecuTypeId: "ecu-1", original: null, modified: { fileName: "m.bin", sizeBytes: 4096 * KB, sha256: "", uploadedAt: "", hasData: true, tag: "Stage 1" }, notes: "", createdAt: "" };
  it("extracts 10SW number glued to suffix from content and filename, and MCU from filename", async () => {
    const a = await analyzeBinary(REAL_NAME, dump(), db.ecuTypes);
    expect(a.detectedSoftwareNumbers).toContain("10SW019614");
    expect(a.fileNameSoftwareNumbers).toContain("10SW019614");
    expect(a.detectedMcus).toContain("TC1793");
  });
  it("SW number alone is not compatibility: wrong size is rejected", async () => {
    const a = await analyzeBinary(REAL_NAME, dump().slice(0, 2048 * KB), db.ecuTypes);
    expect(matchAnalysis(a, [rec], db.ecuTypes, has).kind).toBe("C");
  });
  it("full match on size + ECU + SW", async () => {
    const a = await analyzeBinary(REAL_NAME, dump(), db.ecuTypes);
    expect(matchAnalysis(a, [rec], db.ecuTypes, has).kind).toBe("A");
  });
});

describe("diff-based patching", () => {
  it("applies only the real original→modified differences onto the uploaded file", async () => {
    const ori = new Uint8Array(1024).fill(1); const mod = new Uint8Array(ori); mod[100] = 9; mod[101] = 9; mod[700] = 5;
    const input = new Uint8Array(ori); input[900] = 7; // differs elsewhere (e.g. immo/VIN area)
    const r = await applyDiff(input, computeDiff(ori, mod));
    expect(r.regions).toBe(2); expect(r.bytesChanged).toBe(3);
    expect(r.data[100]).toBe(9); expect(r.data[700]).toBe(5); expect(r.data[900]).toBe(7);
    expect(input[100]).toBe(1);
  });
  it("refuses when the input doesn't hold original bytes in a patched region", async () => {
    const ori = new Uint8Array(64); const mod = new Uint8Array(ori); mod[10] = 1;
    const input = new Uint8Array(ori); input[10] = 3;
    await expect(applyDiff(input, computeDiff(ori, mod))).rejects.toThrow();
  });
});
