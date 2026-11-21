import { describe, expect, it } from "vitest";
import { extractIdentifiers } from "@/services/ecuIdentify";
import { analyzeBinary, detectSoftwareNumbers } from "@/services/ecuProcessingEngine";
import { seedDatabase } from "@/services/ecuStorageService";

const ecus = seedDatabase().ecuTypes;
const REAL_NAME = "TC1793_10375571021200D00N-20251231-122050.bin";
const enc = (s: string) => new TextEncoder().encode(s);
const blank = () => new Uint8Array(0x2000).fill(0xff);
const withText = (t: string) => {
  const d = blank();
  d.set(enc("\0" + t + "\0"), 0x100);
  return d;
};
const swValues = (fileName: string, data: Uint8Array) =>
  extractIdentifiers(fileName, data, ecus)
    .filter((i) => i.kind === "software")
    .map((i) => i.value);

describe("Bosch 1037 software number glued to its version token", () => {
  it(`real file name ${REAL_NAME} → 1037557102 (ecuIdentify, file-name source)`, () => {
    const ids = extractIdentifiers(REAL_NAME, blank(), ecus).filter((i) => i.kind === "software");
    expect(ids.map((i) => i.value)).toEqual(["1037557102"]);
    expect(ids[0]!.source).toBe("file-name");
  });

  it(`real file name ${REAL_NAME} → 1037557102 (ecuProcessingEngine)`, async () => {
    expect(detectSoftwareNumbers([REAL_NAME])).toEqual(["1037557102"]);
    expect((await analyzeBinary(REAL_NAME, blank(), ecus)).fileNameSoftwareNumbers).toContain(
      "1037557102",
    );
  });

  it("glued number inside file content → 1037557102", () => {
    expect(swValues("x.bin", withText("10375571021200D00N"))).toContain("1037557102");
  });

  it("rejects 10375571021200999 (no letter after the 4 version digits)", () => {
    const s = "10375571021200999";
    expect(detectSoftwareNumbers([s])).not.toContain("1037557102");
    expect(swValues(s + ".bin", blank())).not.toContain("1037557102");
    expect(swValues("x.bin", withText(s))).not.toContain("1037557102");
  });
});
