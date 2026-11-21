/**
 * Library ↔ file matching is decided from CONTENT only (software number in the bytes + SHA-256).
 * The file name is a hint and never changes the decision.
 */
import { describe, expect, it } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import { EcuProvider, useEcu } from "@/lib/ecu/store";
import {
  analyzeBinary,
  buildTestBinary,
  contentLibraryMatch,
  contentSoftwareNumbers,
  matchAnalysis,
  sha256Hex,
} from "@/services/ecuProcessingEngine";
import { seedDatabase } from "@/services/ecuStorageService";
import { KNOWN_ERRORS, explainOutcome } from "@/lib/ecu/errorMessages";
import type { BinFileMeta, SoftwareRecord } from "@/services/ecuTypes";

const db = seedDatabase();
const KB = 1024;
const SW = "1037542891";
const has = () => true;

const meta = async (name: string, data: Uint8Array): Promise<BinFileMeta> => ({
  fileName: name,
  sizeBytes: data.length,
  sha256: await sha256Hex(data),
  uploadedAt: "2026-01-01T00:00:00.000Z",
  hasData: true,
});

async function reference() {
  const original = buildTestBinary("EDC17C57", SW, 64 * KB);
  const modified = buildTestBinary("EDC17C57", SW, 64 * KB, 0xaa);
  const rec: SoftwareRecord = {
    id: "sw-ref",
    softwareNumber: SW,
    contentSoftwareNumbers: contentSoftwareNumbers(original),
    ecuTypeId: "ecu-1",
    notes: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    original: { ...(await meta("ori.bin", original)), immutable: true },
    modified: { ...(await meta("mod.bin", modified)), tag: "Stage 1" },
  };
  return { original, rec };
}

const run = async (fileName: string, data: Uint8Array, records: SoftwareRecord[]) =>
  matchAnalysis(await analyzeBinary(fileName, data, db.ecuTypes), records, db.ecuTypes, has);

describe("content-based matching", () => {
  it("1. full match: same content number + same SHA-256 → accepted as the reference (A)", async () => {
    const { original, rec } = await reference();
    const out = await run("ori.bin", original, [rec]);
    expect(out.kind).toBe("A");
    expect(out.identity).toEqual({ status: "reference-match", softwareNumber: SW });
    expect(explainOutcome(out)).toBeNull();
  });

  it("2. same number, different SHA-256 → 'same software but not the saved reference', never A", async () => {
    const { original, rec } = await reference();
    const other = new Uint8Array(original);
    other[0x2000] = 0x12;
    const out = await run("ori.bin", other, [rec]);
    expect(out.kind).not.toBe("A");
    expect(out.kind).toBe("S"); // candidate only: needs a processing profile + all checks
    expect(out.identity.status).toBe("same-sw-different-file");
    expect(KNOWN_ERRORS["same-sw-different-file"].what).toBe(
      "الملف من السوفت وير نفسه لكنه ليس النسخة المرجعية المحفوظة.",
    );
    // When something else also differs (here: size) it is rejected with the same identity message.
    const small = await run("x.bin", buildTestBinary("EDC17C57", SW, 32 * KB), [rec]);
    expect(small.kind).toBe("C");
    expect(explainOutcome(small)).toEqual(KNOWN_ERRORS["same-sw-different-file"]);
  });

  it("3. content number not registered → 'no registered software with this number' (B)", async () => {
    const { rec } = await reference();
    const out = await run("x.bin", buildTestBinary("EDC17C57", "1037999999", 64 * KB), [rec]);
    expect(out.kind).toBe("B");
    expect(out.identity).toEqual({ status: "not-registered", softwareNumber: "1037999999" });
    expect(explainOutcome(out)?.what).toBe("لم يتم العثور على سوفت وير مسجل بهذا الرقم.");
  });

  it("4. different file name, matching content → still A (name ignored)", async () => {
    const { original, rec } = await reference();
    for (const name of ["random_name.bin", "TC1793_1037999999-wrong.bin", "1037000000.bin"]) {
      const out = await run(name, original, [rec]);
      expect(out.kind).toBe("A");
      expect(out.identity.status).toBe("reference-match");
    }
  });

  it("name alone never matches: registered number only in the file name, none in content → C", async () => {
    const { rec } = await reference();
    const noSw = new Uint8Array(64 * KB);
    for (let i = 0; i < noSw.length; i++) noSw[i] = (i * 37 + 11) & 0xff;
    const out = await run(`TC1793_${SW}.bin`, noSw, [rec]);
    expect(out.analysis.fileNameSoftwareNumbers).toContain(SW); // still shown as a hint
    expect(out.kind).toBe("C");
    expect(out.identity.status).toBe("no-content-sw");
    expect(explainOutcome(out)).toEqual(KNOWN_ERRORS["sw-not-found"]);
  });

  it("matches by the number stored from the original's content, not the typed one", async () => {
    const { original, rec } = await reference();
    const typo = { ...rec, softwareNumber: "1037000000" }; // user typo; content number is SW
    const r = contentLibraryMatch({ detectedSoftwareNumbers: [SW], sha256: rec.original!.sha256 }, [
      typo,
    ]);
    expect(r.identity.status).toBe("reference-match");
    expect((await run("x.bin", original, [typo])).kind).toBe("A");
    // Legacy record without stored content numbers falls back to the typed number.
    const { contentSoftwareNumbers: _dropped, ...legacy } = rec;
    expect((await run("x.bin", original, [legacy])).kind).toBe("A");
  });
});

describe("saving a record stores the content software number and the original's SHA-256", () => {
  it("saveSoftware extracts numbers from the original's bytes (not its name)", async () => {
    localStorage.clear();
    const original = buildTestBinary("EDC17C57", SW, 64 * KB);
    const m = await meta("named_1037999999.bin", original);
    let ctx: ReturnType<typeof useEcu> | null = null;
    const Probe = () => {
      ctx = useEcu();
      return null;
    };
    render(
      <EcuProvider>
        <Probe />
      </EcuProvider>,
    );
    await waitFor(() => expect(ctx!.ready).toBe(true));
    let id = "";
    act(() => {
      id = ctx!.saveSoftware(
        {
          softwareNumber: SW,
          ecuTypeId: "ecu-1",
          notes: "",
          original: { ...m, immutable: true },
          modified: null,
        },
        { original },
      );
    });
    await waitFor(() => expect(ctx!.software.find((s) => s.id === id)).toBeTruthy());
    const saved = ctx!.software.find((s) => s.id === id)!;
    expect(saved.contentSoftwareNumbers).toEqual([SW]);
    expect(saved.contentSoftwareNumbers).not.toContain("1037999999");
    expect(saved.original?.sha256).toBe(await sha256Hex(original));
  });
});
