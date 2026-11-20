import { describe, expect, it } from "vitest";
import { extractIdentifiers, identifyFile } from "@/services/ecuIdentify";
import { seedDatabase } from "@/services/ecuStorageService";

const db = seedDatabase();
const ecus = db.ecuTypes;
const enc = (s: string) => new TextEncoder().encode(s);

function build(parts: { at: number; text: string }[], size = 0x2000): Uint8Array {
  const d = new Uint8Array(size).fill(0xff);
  for (const p of parts) d.set(enc(p.text), p.at);
  return d;
}

describe("identifier extraction with provenance", () => {
  it("extracts a Bosch 10SW software number with its byte offset and high confidence", () => {
    const d = build([{ at: 0x100, text: "\0" + "10SW0196141200G00I" + "\0" }]);
    const ids = extractIdentifiers("x.bin", d, ecus);
    const sw = ids.find((i) => i.kind === "software" && i.source !== "file-name");
    expect(sw).toBeTruthy();
    expect(sw!.value).toBe("10SW0196141200G00I");
    expect(sw!.offset).toBe(0x101);
    expect(sw!.confidence).toBe("high");
  });

  it("marks a software number found only in the file name as low confidence, offset null", () => {
    const d = build([]);
    const ids = extractIdentifiers("TC1793_10SW0196141200G00I.bin", d, ecus);
    const sw = ids.find((i) => i.kind === "software");
    expect(sw?.source).toBe("file-name");
    expect(sw?.confidence).toBe("low");
    expect(sw?.offset).toBeNull();
  });

  it("raises ECU-code confidence to high only when it matches a known type", () => {
    const d = build([
      { at: 0x40, text: "\0EDC17_C57\0" },
      { at: 0x200, text: "\0SOMEOTHER99\0" },
    ]);
    const ids = extractIdentifiers("x.bin", d, ecus);
    const ecu = ids.find((i) => i.kind === "ecu-code" && i.value.includes("C57"));
    expect(ecu?.confidence).toBe("high");
  });

  it("detects the MCU from the Bosch startup-block label, not just the file name", () => {
    const d = build([{ at: 0x300, text: "\0ME(D)/EDC17 SB_V23.00.01/1793\0" }]);
    const ids = extractIdentifiers("no_hint.bin", d, ecus);
    const mcu = ids.find((i) => i.kind === "mcu" && i.source !== "file-name");
    expect(mcu?.value).toBe("TC1793");
    expect(mcu?.confidence).toBe("high");
  });

  it("does not invent hardware/calibration IDs — unproven patterns are 'unknown-label' with low confidence", () => {
    const d = build([{ at: 0x80, text: "\x0003L906018AB\x00" }]);
    const ids = extractIdentifiers("x.bin", d, ecus);
    const u = ids.find((i) => i.value === "03L906018AB");
    expect(u?.kind).toBe("unknown-label");
    expect(u?.confidence).toBe("low");
    // never promoted to "hardware"
    expect(ids.some((i) => i.kind === "hardware")).toBe(false);
  });

  it("records multiple software numbers at different offsets (identity block vs sub-components)", () => {
    const d = build([
      { at: 0x100, text: "\0" + "10SW0196141200G00I" + "\0" },
      { at: 0x800, text: "\0" + "10SW0151551200G00I" + "\0" },
    ]);
    const sws = extractIdentifiers("x.bin", d, ecus).filter(
      (i) => i.kind === "software" && i.source !== "file-name",
    );
    expect(new Set(sws.map((s) => s.value))).toEqual(
      new Set(["10SW0196141200G00I", "10SW0151551200G00I"]),
    );
    expect(sws.every((s) => typeof s.offset === "number")).toBe(true);
  });

  it("identifyFile summarises content software numbers separately from the file name", async () => {
    const d = build([{ at: 0x100, text: "\0" + "1037542891" + "\0" }]);
    const sum = await identifyFile("wrongname_9999999999.bin", d, ecus);
    expect(sum.contentSoftwareNumbers).toContain("1037542891");
    expect(sum.contentSoftwareNumbers).not.toContain("9999999999");
    expect(sum.readable).toBe(true);
  });

  it("recognises a software number glued to the version token", async () => {
    const d = build([{ at: 0x100, text: "\0" + "10375571021200D00N" + "\0" }]);
    const sum = await identifyFile("x.bin", d, ecus);
    expect(sum.contentSoftwareNumbers).toContain("1037557102");
  });

  it("still rejects longer pure-digit runs", async () => {
    const d = build([{ at: 0x100, text: "\0" + "103755710212345678" + "\0" }]);
    const sum = await identifyFile("x.bin", d, ecus);
    expect(sum.contentSoftwareNumbers).not.toContain("1037557102");
  });
});
