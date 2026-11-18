/**
 * Regression tests pinning fixes made after analysing real client files and earlier reviews.
 * SYNTHETIC reconstructions of the observed structure — not the client binaries, and not proof
 * that any real vehicle file is processed correctly.
 */
import { describe, expect, it } from "vitest";
import {
  detectMcus,
  extractIdentifiers,
  modificationPolicy,
  computeDiff,
} from "@/services/ecuProcessingEngine";
import { seedDatabase } from "@/services/ecuStorageService";

const db = seedDatabase();
const enc = (s: string) => new TextEncoder().encode(s);

describe("regression: safety policy cannot be bypassed via naming", () => {
  it.each([
    "off999",
    "EGR-OFF",
    "DTC_P24C6_P24C7",
    "P24C6",
    "FAP removal",
    "DPF delete",
    "AdBlue off",
    "NOx",
    "swirl flaps",
    "lambda off",
  ])("blocks file-name/tag style '%s'", (t) => expect(modificationPolicy(t).allowed).toBe(false));
  it("blocks the exact real client file name", () => {
    expect(
      modificationPolicy("TC1793_10SW0196141200G00I-20260711-122130.bin - DTC P24C6 P24C7").allowed,
    ).toBe(false);
  });
  it("still allows genuinely neutral tuning labels", () => {
    for (const ok of ["Stage 1", "Stage 2", "Power upgrade", "Calibration review"])
      expect(modificationPolicy(ok).allowed).toBe(true);
  });
});

describe("regression: MCU read from content, not just the file name", () => {
  it("detects TC1793 from the Bosch startup-block label", () => {
    expect(detectMcus("ME(D)/EDC17 SB_V23.00.01/1793")).toContain("TC1793");
  });
  it("identifier extraction records the MCU with content provenance", () => {
    const d = new Uint8Array(0x1000).fill(0xff);
    d.set(enc("\x00ME(D)/EDC17 SB_V23.00.01/1793\x00"), 0x40);
    const mcu = extractIdentifiers("plain.bin", d, db.ecuTypes).find((i) => i.kind === "mcu");
    expect(mcu?.source).toBe("content-pattern");
  });
});

describe("regression: identity block carries a different software number than sub-components", () => {
  it("surfaces BOTH software numbers with distinct offsets (does not collapse to one)", () => {
    // Observed in real B/C: 10SW015155 in the identity block, 10SW019614 elsewhere.
    const d = new Uint8Array(0x300000).fill(0xff);
    d.set(enc("\x0010SW0151551200G00I\x00"), 0x1401a);
    d.set(enc("\x0010SW0196141200G00I\x00"), 0x2001a);
    const sws = extractIdentifiers("x.bin", d, db.ecuTypes).filter(
      (i) => i.kind === "software" && i.source !== "file-name",
    );
    expect(new Set(sws.map((s) => s.value))).toEqual(
      new Set(["10SW0151551200G00I", "10SW0196141200G00I"]),
    );
  });
});

describe("regression: computeDiff gap=0 keeps contiguous runs as one region", () => {
  it("does not split a contiguous change into one-byte regions", () => {
    const a = new Uint8Array(64);
    const b = new Uint8Array(a);
    b.fill(7, 10, 20);
    expect(computeDiff(a, b, 0)).toHaveLength(1);
  });
});
