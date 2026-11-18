/**
 * Rule-based transfer engine tests.
 * These use SYNTHETIC binaries: they prove the engine logic (scope, fail-closed checks, checksum rewrite),
 * NOT that any real ECU file is handled correctly.
 */
import { describe, expect, it } from "vitest";
import {
  buildTestBinary,
  computeChecksum,
  evaluateTransfer,
  sha256Hex,
  testProfileOnReference,
  validateProfileShape,
  verifyRule,
} from "@/services/ecuProcessingEngine";
import { writeStoredChecksum } from "@/services/ecuChecksum";
import { seedDatabase } from "@/services/ecuStorageService";
import { parseHex, parseRanges } from "@/lib/ecu/hex";
import type { ChecksumRule, ProcessingProfile, SoftwareRecord } from "@/services/ecuTypes";

const ascii = (s: string) => new TextEncoder().encode(s);

describe('checksum algorithms match published check values (input "123456789")', () => {
  const data = ascii("123456789");
  const r = (
    algorithm: ChecksumRule["algorithm"],
    complement: ChecksumRule["complement"] = "none",
  ): ChecksumRule => ({
    id: "x",
    label: "x",
    algorithm,
    ranges: [
      {
        start: 0,
        end:
          data.length - (algorithm.startsWith("sum16") ? 1 : algorithm.startsWith("sum32") ? 1 : 0),
      },
    ],
    storeOffset: 0,
    storeEndian: "be",
    complement,
  });
  it("CRC-32/ISO-HDLC = 0xCBF43926", () =>
    expect(computeChecksum(r("crc32"), data)).toBe(0xcbf43926));
  it("CRC-16/CCITT-FALSE = 0x29B1", () =>
    expect(computeChecksum(r("crc16-ccitt"), data)).toBe(0x29b1));
  it("sum8 = 0xDD (477 mod 256), ones = 0x22, twos = 0x23", () => {
    expect(computeChecksum(r("sum8"), data)).toBe(477 & 0xff);
    expect(computeChecksum(r("sum8", "ones"), data)).toBe(~477 & 0xff);
    expect(computeChecksum(r("sum8", "twos"), data)).toBe(-477 & 0xff);
  });
  it('sum16-be / sum16-le over "12345678"', () => {
    const d = ascii("12345678");
    const be = (0x3132 + 0x3334 + 0x3536 + 0x3738) & 0xffff;
    const le = (0x3231 + 0x3433 + 0x3635 + 0x3837) & 0xffff;
    expect(computeChecksum({ ...r("sum16-be"), ranges: [{ start: 0, end: 8 }] }, d)).toBe(be);
    expect(computeChecksum({ ...r("sum16-le"), ranges: [{ start: 0, end: 8 }] }, d)).toBe(le);
  });
  it("sum32-be wraps modulo 2^32", () => {
    const d = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x02]);
    expect(computeChecksum({ ...r("sum32-be"), ranges: [{ start: 0, end: 8 }] }, d)).toBe(1);
  });
});

/* ---------- Synthetic fixture ---------- */
const SIZE = 64 * 1024;
const SW = "1037383736";
const db = seedDatabase();
const ecu = db.ecuTypes.find((e) => e.code === "EDC16C39")!;
const RULES: ChecksumRule[] = [
  {
    id: "cs1",
    label: "Data sum16",
    algorithm: "sum16-be",
    ranges: [{ start: 0x0, end: 0x8000 }],
    storeOffset: 0xfff8,
    storeEndian: "be",
    complement: "twos",
  },
  {
    id: "cs2",
    label: "Main CRC",
    algorithm: "crc32",
    ranges: [
      { start: 0x0, end: 0xfff0 },
      { start: 0xfff8, end: 0xfffa },
    ],
    storeOffset: 0xfff0,
    storeEndian: "be",
    complement: "none",
  },
];
const fixCs = (d: Uint8Array) => {
  for (const r of RULES) writeStoredChecksum(r, d, computeChecksum(r, d));
  return d;
};

function baseOriginal(): Uint8Array {
  const d = buildTestBinary("EDC16C39", SW, SIZE);
  let x = 1234567;
  for (let i = 0x1000; i < 0xff00; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    d[i] = x >>> 24;
  } // deterministic pseudo-content
  return d;
}
const ORIGINAL = fixCs(baseOriginal());
const MODIFIED = (() => {
  const d = new Uint8Array(ORIGINAL);
  for (let i = 0x4100; i < 0x4110; i++) d[i] = ((d[i] ?? 0) + 5) & 0xff;
  d[0x4800] = 0x77;
  return fixCs(d);
})();
/** A different car's read: same software, differs outside the maps (e.g. coding/VIN area). */
const SIMILAR = (() => {
  const d = new Uint8Array(ORIGINAL);
  for (let i = 0x9000; i < 0x9011; i++) d[i] = 0x42;
  return fixCs(d);
})();

const profile = (over: Partial<ProcessingProfile> = {}): ProcessingProfile => ({
  id: "prof-1",
  name: "EDC16C39 test",
  ecuTypeId: ecu.id,
  softwareNumbers: [SW],
  source: "synthetic test definition",
  calibrationRegions: [{ id: "c1", label: "Map area A", start: 0x4000, end: 0x5000 }],
  identityRegions: [{ id: "i1", label: "Header", start: 0x100, end: 0x140 }],
  checksumRules: RULES,
  notes: "",
  createdAt: "",
  updatedAt: "",
  ...over,
});

async function recordFor(
  original: Uint8Array,
  modified: Uint8Array,
  tag = "Stage 1",
): Promise<SoftwareRecord> {
  return {
    id: "sw-t",
    softwareNumber: SW,
    ecuTypeId: ecu.id,
    notes: "",
    createdAt: "",
    original: {
      fileName: "o.bin",
      sizeBytes: original.length,
      sha256: await sha256Hex(original),
      uploadedAt: "",
      hasData: true,
      immutable: true,
    },
    modified: {
      fileName: "m.bin",
      sizeBytes: modified.length,
      sha256: await sha256Hex(modified),
      uploadedAt: "",
      hasData: true,
      tag,
    },
  };
}
const status = (d: { checks: { id: string; status: string }[] }, id: string) =>
  d.checks.find((c) => c.id === id)?.status;

describe("rule-based transfer onto a NEW file", () => {
  it("fixture sanity: reference files carry valid checksums", () => {
    for (const r of RULES) {
      expect(verifyRule(r, ORIGINAL).ok).toBe(true);
      expect(verifyRule(r, MODIFIED).ok).toBe(true);
    }
  });

  it("transfers only calibration bytes, keeps the new file's own data, rewrites checksums", async () => {
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const input = new Uint8Array(SIMILAR);
    const before = await sha256Hex(input);
    const d = await evaluateTransfer(input, ORIGINAL, MODIFIED, rec, ecu, [profile()]);
    expect(d.checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(d.allowed).toBe(true);
    expect(d.mode).toBe("transfer");
    const out = d.output!.data;
    expect(await sha256Hex(input)).toBe(before); // input never mutated
    expect(Array.from(out.slice(0x4000, 0x5000))).toEqual(
      Array.from(MODIFIED.slice(0x4000, 0x5000)),
    );
    expect(Array.from(out.slice(0x9000, 0x9011))).toEqual(
      Array.from(SIMILAR.slice(0x9000, 0x9011)),
    ); // new file's own data kept
    for (const r of RULES) expect(verifyRule(r, out).ok).toBe(true);
    expect(d.output!.identicalToLibraryModified).toBe(false); // NOT a copy of the old modified file
    expect(d.output!.sha256).not.toBe(await sha256Hex(MODIFIED));
    for (let i = 0; i < SIZE; i++)
      if (out[i] !== input[i]) expect((i >= 0x4000 && i < 0x5000) || i >= 0xfff0).toBe(true);
  });

  it("copy mode: a file identical to the original yields exactly the reference modified file", async () => {
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const d = await evaluateTransfer(new Uint8Array(ORIGINAL), ORIGINAL, MODIFIED, rec, ecu, [
      profile(),
    ]);
    expect(d.allowed).toBe(true);
    expect(d.mode).toBe("copy");
    expect(d.output!.identicalToLibraryModified).toBe(true);
    expect(status(d, "copy-consistency")).toBe("pass");
  });

  it("rejects when the software number is not covered by the profile (SW alone never decides)", async () => {
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const d = await evaluateTransfer(new Uint8Array(SIMILAR), ORIGINAL, MODIFIED, rec, ecu, [
      profile({ softwareNumbers: ["1037000000"] }),
    ]);
    expect(d.allowed).toBe(false);
    expect(status(d, "profile")).toBe("fail");
  });

  it("rejects ambiguous profiles", async () => {
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const d = await evaluateTransfer(new Uint8Array(SIMILAR), ORIGINAL, MODIFIED, rec, ecu, [
      profile(),
      profile({ id: "prof-2" }),
    ]);
    expect(d.allowed).toBe(false);
    expect(status(d, "profile")).toBe("fail");
  });

  it("rejects when the reference modification touches bytes outside the documented maps", async () => {
    const mod = new Uint8Array(MODIFIED);
    mod[0x9500] = 0x01;
    fixCs(mod);
    const rec = await recordFor(ORIGINAL, mod);
    const d = await evaluateTransfer(new Uint8Array(SIMILAR), ORIGINAL, mod, rec, ecu, [profile()]);
    expect(d.allowed).toBe(false);
    expect(status(d, "scope")).toBe("fail");
  });

  it("rejects when the new file's base calibration differs from the reference original", async () => {
    const input = new Uint8Array(SIMILAR);
    input[0x4f00] = (input[0x4f00] ?? 0) ^ 0xff;
    fixCs(input);
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const d = await evaluateTransfer(input, ORIGINAL, MODIFIED, rec, ecu, [profile()]);
    expect(d.allowed).toBe(false);
    expect(status(d, "cal-content")).toBe("fail");
  });

  it("rejects when an identity region differs", async () => {
    const input = new Uint8Array(SIMILAR);
    input[0x120] = 0x00;
    fixCs(input);
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const d = await evaluateTransfer(input, ORIGINAL, MODIFIED, rec, ecu, [profile()]);
    expect(d.allowed).toBe(false);
    expect(status(d, "identity")).toBe("fail");
  });

  it("rejects a checksum definition that does not reproduce the values stored in the real reference files", async () => {
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const wrong: ChecksumRule[] = [{ ...RULES[0]!, algorithm: "sum16-le" }, RULES[1]!];
    const d = await evaluateTransfer(new Uint8Array(SIMILAR), ORIGINAL, MODIFIED, rec, ecu, [
      profile({ checksumRules: wrong }),
    ]);
    expect(d.allowed).toBe(false);
    expect(status(d, "cs-cs1")).toBe("fail");
    expect(d.output).toBeUndefined();
  });

  it("rejects a checksum rule that matches but does not cover the modified maps (proves nothing)", async () => {
    // A genuine CRC over the header only: it matches the stored value in every file, but never sees the maps.
    const headerOnly: ChecksumRule = {
      id: "h",
      label: "Header CRC",
      algorithm: "crc32",
      ranges: [{ start: 0x0, end: 0x1000 }],
      storeOffset: 0xffe0,
      storeEndian: "be",
      complement: "none",
    };
    const fix = (d: Uint8Array) => {
      writeStoredChecksum(headerOnly, d, computeChecksum(headerOnly, d));
      return d;
    };
    const o = fix(new Uint8Array(ORIGINAL));
    const m = fix(new Uint8Array(MODIFIED));
    const inp = fix(new Uint8Array(SIMILAR));
    const r2 = await recordFor(o, m);
    const d = await evaluateTransfer(inp, o, m, r2, ecu, [
      profile({ checksumRules: [headerOnly] }),
    ]);
    expect(status(d, "cs-h")).toBe("pass"); // the generic algorithm does match...
    expect(status(d, "cs-coverage")).toBe("fail"); // ...but it is rejected as unproven
    expect(d.allowed).toBe(false);
  });

  it("rejects a covering rule whose stored value in the real modified file does not match its computation", async () => {
    // Rule covers the maps, but the modified file stores the ORIGINAL's value: the ECU does not use this rule there.
    const fake: ChecksumRule = {
      id: "f",
      label: "Fake",
      algorithm: "sum8",
      ranges: [{ start: 0x4000, end: 0x5000 }],
      storeOffset: 0xffe8,
      storeEndian: "be",
      complement: "none",
    };
    const o = new Uint8Array(ORIGINAL);
    const m = new Uint8Array(MODIFIED);
    writeStoredChecksum(fake, o, computeChecksum(fake, o));
    writeStoredChecksum(fake, m, computeChecksum(fake, o)); // same stored value in both
    const checks = testProfileOnReference(profile({ checksumRules: [fake, ...RULES] }), o, m);
    expect(checks.find((c) => c.id === "cs-f")?.status).toBe("fail");
  });

  it("rejects a new file whose checksum is already invalid (corrupt read)", async () => {
    const input = new Uint8Array(SIMILAR);
    input[0x9100] = (input[0x9100] ?? 0) ^ 0x01; // no checksum fix
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const d = await evaluateTransfer(input, ORIGINAL, MODIFIED, rec, ecu, [profile()]);
    expect(d.allowed).toBe(false);
    expect(status(d, "cs-input")).toBe("fail");
  });

  it("rejects profiles without checksum rules (cannot prove integrity)", async () => {
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const d = await evaluateTransfer(new Uint8Array(SIMILAR), ORIGINAL, MODIFIED, rec, ecu, [
      profile({ checksumRules: [] }),
    ]);
    expect(d.allowed).toBe(false);
    expect(status(d, "profile-shape")).toBe("fail");
  });

  it("rejects emissions-related map labels even with a valid tag", async () => {
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const d = await evaluateTransfer(new Uint8Array(SIMILAR), ORIGINAL, MODIFIED, rec, ecu, [
      profile({
        calibrationRegions: [{ id: "c1", label: "EGR off map", start: 0x4000, end: 0x5000 }],
      }),
    ]);
    expect(d.allowed).toBe(false);
    expect(status(d, "policy-profile")).toBe("fail");
  });

  it("rejects when stored reference bytes do not match their recorded hashes", async () => {
    const rec = await recordFor(ORIGINAL, MODIFIED);
    const tampered = new Uint8Array(MODIFIED);
    tampered[0x4105] = 0;
    const d = await evaluateTransfer(new Uint8Array(SIMILAR), ORIGINAL, tampered, rec, ecu, [
      profile(),
    ]);
    expect(d.allowed).toBe(false);
    expect(status(d, "reference")).toBe("fail");
  });
});

describe("profile validation & reference self-test", () => {
  it("flags structural problems", () => {
    const p = profile({
      source: "",
      calibrationRegions: [
        { id: "a", label: "A", start: 0x4000, end: 0x5000 },
        { id: "b", label: "B", start: 0x4800, end: 0x6000 },
      ],
      checksumRules: [{ ...RULES[0]!, storeOffset: 0x4010 }],
    });
    const e = validateProfileShape(p, SIZE).join(" | ");
    expect(e).toMatch(/متداخلة/);
    expect(e).toMatch(/مصدر/);
    expect(e).toMatch(/داخل منطقة المعايرة/);
  });
  it("store offset inside its own covered range is rejected", () => {
    expect(
      validateProfileShape(
        profile({ checksumRules: [{ ...RULES[1]!, storeOffset: 0x10 }] }),
        SIZE,
      ).join(),
    ).toMatch(/داخل النطاق/);
  });
  it("testProfileOnReference passes on consistent definitions and fails on wrong ones", () => {
    expect(
      testProfileOnReference(profile(), ORIGINAL, MODIFIED).every((c) => c.status !== "fail"),
    ).toBe(true);
    expect(
      testProfileOnReference(
        profile({ calibrationRegions: [{ id: "c", label: "Small", start: 0x4100, end: 0x4108 }] }),
        ORIGINAL,
        MODIFIED,
      ).some((c) => c.id === "scope" && c.status === "fail"),
    ).toBe(true);
  });
});

describe("hex input parsing", () => {
  it("parses hex with or without 0x and rejects junk", () => {
    expect(parseHex("0x1F00")).toBe(0x1f00);
    expect(parseHex("ff")).toBe(255);
    expect(parseHex("12g")).toBeNaN();
    expect(parseRanges("0x0-0x100, 200-300")).toEqual([
      { start: 0, end: 0x100 },
      { start: 0x200, end: 0x300 },
    ]);
  });
});
