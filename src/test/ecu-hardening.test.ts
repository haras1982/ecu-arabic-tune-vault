import { describe, expect, it } from "vitest";
import { inspectContent, modificationPolicy } from "@/services/ecuProcessingEngine";

describe("content inspection does not trust the extension", () => {
  const png = new Uint8Array(4096).fill(1);
  png.set([0x89, 0x50, 0x4e, 0x47]);
  it.each([
    ["PNG", png],
    ["empty", new Uint8Array(0)],
    ["tiny", new Uint8Array(100).map((_, i) => i)],
    ["blank 0xFF", new Uint8Array(8192).fill(0xff)],
    ["blank 0x00", new Uint8Array(8192)],
    ["plain text", new TextEncoder().encode("hello world ".repeat(400))],
  ])("rejects %s", (_n, d) => {
    expect(inspectContent(d).ok).toBe(false);
  });
  it("accepts a plausible binary dump", () => {
    const d = new Uint8Array(4096).map((_, i) => (i * 31 + 7) & 0xff);
    expect(inspectContent(d).ok).toBe(true);
  });
});

describe("safety policy resists tag/name evasion (regression)", () => {
  it.each([
    "D P F off",
    "d.p.f delete",
    "D-P-F",
    "ＤＰＦ off",
    "dp​f off",
    "E G R off",
    "e_g_r",
    "AdBlue",
    "ad blue delete",
    "Ad-Blue off",
    "S.C.R off",
    "NOx sensor",
    "lambda",
    "O2 sensor off",
    "decat",
    "cat off",
    "P2002",
    "p 2 0 0 2",
    "DTC OFF",
    "DTC-P24C6",
    "speed limiter off",
    "immo off",
    "airbag",
    "ESP off",
    "ABS off",
    "swirl delete",
    "إلغاء DPF",
    "تعطيل EGR",
  ])("blocks %s", (tag) => {
    expect(modificationPolicy(tag).allowed).toBe(false);
  });
  it("still allows an ordinary neutral tag", () => {
    expect(modificationPolicy("Calibration review").allowed).toBe(true);
    expect(modificationPolicy("Stage 1").allowed).toBe(true);
  });
});
