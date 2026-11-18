import { describe, expect, it } from "vitest";
import { evaluateCompatibility, type CompatInput } from "@/services/ecuCompatibility";
import { seedDatabase } from "@/services/ecuStorageService";
import { buildTestBinary, sha256Hex } from "@/services/ecuProcessingEngine";
import type { ProcessingProfile, SoftwareRecord } from "@/services/ecuTypes";

const db = seedDatabase();
const ecu = db.ecuTypes.find((e) => e.code === "EDC17C57")!;
const enc = (s: string) => new TextEncoder().encode(s);
const SIZE = 64 * 1024;

/** Synthetic file carrying real content identifiers. */
function synth(sw: string, code = "EDC17_C57", mcu = true): Uint8Array {
  const d = new Uint8Array(SIZE).fill(0xff);
  d.set(enc(`\0${code}\0SW:${sw}\0${sw}\0`), 0x100);
  if (mcu) d.set(enc("\0ME(D)/EDC17 SB_V23.00.01/1793\0"), 0x400);
  return d;
}

const status = (r: ReturnType<typeof evaluateCompatibility>, id: string) =>
  r.levels.find((l) => l.id === id)?.status;

async function base(over: Partial<CompatInput> = {}): Promise<CompatInput> {
  const ref = synth("10SW019614");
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
    input: synth("10SW019614"),
    inputName: "new.bin",
    reference: ref,
    referenceMeta: rec.original,
    record: rec,
    ecu,
    profiles: [],
    intentTag: "inspection",
    ...over,
  };
}

describe("compatibility engine (separate from comparison)", () => {
  it("matching ECU/MCU/size/software but no profile → conditional, never 'compatible'", async () => {
    const r = evaluateCompatibility(await base());
    expect(status(r, "ecu")).toBe("pass");
    expect(status(r, "software")).toBe("pass");
    expect(status(r, "size")).toBe("pass");
    expect(r.verdict).toBe("conditional");
  });

  it("rejects on policy when the intent is emissions/DTC related (gating)", async () => {
    const r = evaluateCompatibility(await base({ intentTag: "off999 DTC P24C6" }));
    expect(status(r, "policy")).toBe("fail");
    expect(r.verdict).toBe("rejected");
  });

  it("rejects when the content software number is disjoint from the reference's", async () => {
    const r = evaluateCompatibility(await base({ input: synth("10SW000111") }));
    expect(status(r, "software")).toBe("fail");
    expect(r.verdict).toBe("rejected");
  });

  it("software set overlap (some match, some differ) is 'unknown', not a pass", async () => {
    const input = new Uint8Array(synth("10SW019614"));
    input.set(enc("\x0010SW888888\x00"), 0x900); // extra, non-matching SW in content
    const r = evaluateCompatibility(await base({ input }));
    // reference has only 10SW019614; input has {019614, 888888} → overlap → unknown
    expect(status(r, "software")).toBe("unknown");
    expect(["conditional", "unknown"]).toContain(r.verdict);
  });

  it("rejects on size mismatch (gating)", async () => {
    const r = evaluateCompatibility(
      await base({ input: buildTestBinary("EDC17C57", "10SW019614", 32 * 1024) }),
    );
    expect(status(r, "size")).toBe("fail");
    expect(r.verdict).toBe("rejected");
  });

  it("ECU code that resolves to a different type of the same family fails the gate", async () => {
    // Record/type is EDC17C57; file content says EDC17_C64 (same length once normalised) → contradiction.
    const r = evaluateCompatibility(await base({ input: synth("10SW019614", "EDC17_C64") }));
    expect(status(r, "ecu")).toBe("fail");
    expect(r.verdict).toBe("rejected");
  });

  it("missing ECU code in content is 'unknown' on the gate, not a silent pass", async () => {
    const d = new Uint8Array(SIZE).fill(0xff);
    d.set(enc("\x00SW:10SW019614\x0010SW019614\x00"), 0x100);
    const r = evaluateCompatibility(await base({ input: d }));
    expect(status(r, "ecu")).toBe("unknown");
    expect(["conditional", "unknown", "rejected"]).toContain(r.verdict); // never "compatible"
    expect(r.verdict).not.toBe("compatible");
  });

  it("calibration content differing from the reference inside profile maps fails (gating)", async () => {
    const ref = synth("10SW019614");
    const input = new Uint8Array(ref);
    input[0x4100] = (input[0x4100] ?? 0) ^ 0xff;
    const prof: ProcessingProfile = {
      id: "p",
      name: "t",
      ecuTypeId: ecu.id,
      softwareNumbers: ["10SW019614"],
      source: "doc",
      calibrationRegions: [{ id: "c", label: "map", start: 0x4000, end: 0x5000 }],
      identityRegions: [],
      checksumRules: [
        {
          id: "k",
          label: "crc",
          algorithm: "crc32",
          ranges: [{ start: 0, end: 0x3000 }],
          storeOffset: 0x3000,
          storeEndian: "be",
          complement: "none",
        },
      ],
      notes: "",
      createdAt: "",
      updatedAt: "",
    };
    const b = await base({ input, reference: ref, profiles: [prof] });
    const r = evaluateCompatibility(b);
    expect(status(r, "calibration-regions")).toBe("fail");
    expect(r.verdict).toBe("rejected");
  });

  it("never invents a hardware or calibration ID verdict", async () => {
    const r = evaluateCompatibility(await base());
    expect(status(r, "hardware")).toBe("unknown");
    expect(status(r, "calibration")).toBe("unknown");
  });
});
