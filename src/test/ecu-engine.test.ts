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
