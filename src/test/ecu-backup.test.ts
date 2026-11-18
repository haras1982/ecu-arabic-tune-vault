import { describe, expect, it, vi } from "vitest";
import { buildBackup, sha256Hex, verifyBackup, zipRead, zipStore } from "@/services/ecuBackup";
import { ecuStorageService, type ExportedBlob } from "@/services/ecuStorageService";

const bytesOf = (n: number, seed: number) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);

async function sample() {
  const orig = bytesOf(4096, 1);
  const mod = bytesOf(4096, 2);
  const ref = bytesOf(2048, 3);
  const out = bytesOf(1024, 4);
  const db = {
    ecuTypes: [{ id: "ecu-1" }, { id: "ecu-2" }],
    software: [
      {
        id: "sw-a",
        original: { sha256: await sha256Hex(orig) },
        modified: { sha256: await sha256Hex(mod) },
        references: [{ id: "r1", sha256: await sha256Hex(ref) }],
      },
      { id: "sw-b", original: { sha256: "f".repeat(64) }, modified: null },
    ],
    logs: [{ id: "l1", outputBlobKey: "out-1" }],
    profiles: [],
    audit: [{ id: "a1" }, { id: "a2" }],
    comparisons: [{ id: "c1" }],
  };
  // deliberately odd spacing: the backup must keep the exact raw string
  const dbRaw = JSON.stringify(db, null, 1) + "  ";
  const blobs: ExportedBlob[] = [
    { key: "sw-a:original", data: orig, source: "both", conflict: false },
    { key: "sw-a:modified", data: mod, source: "idb", conflict: false },
    { key: "sw-a:ref:r1", data: ref, source: "memory", conflict: false },
    { key: "out-1", data: out, source: "idb", conflict: false },
    { key: "stray:key", data: bytesOf(10, 9), source: "idb", conflict: false },
  ];
  return { dbRaw, blobs };
}

describe("Phase 0 backup", () => {
  it("round-trips: counts, files, SHA-256 and exact raw database string", async () => {
    const { dbRaw, blobs } = await sample();
    const { bytes, manifest } = await buildBackup({
      createdAt: "2026-11-18T12:00:00.000Z",
      origin: "https://x.test",
      dbRaw,
      blobs,
    });
    expect(manifest.totals.files).toBe(5);
    const v = await verifyBackup(bytes);
    expect(v.ok).toBe(true);
    expect(v.errors).toEqual([]);
    expect(v.counts).toEqual({
      ecuTypes: 2,
      software: 2,
      logs: 1,
      profiles: 0,
      audit: 2,
      comparisons: 1,
    });
    expect(v.files).toMatchObject({ total: 5, verified: 5 });
    const z = zipRead(bytes);
    expect(new TextDecoder().decode(z.entries.get("database.json"))).toBe(dbRaw);
    expect(z.entries.has("SHA256SUMS.txt")).toBe(true);
    // metadata cross-check: sw-b original is not in the browser (reported, not fatal), stray is unreferenced
    expect(v.crossCheck.expectedFromMetadata).toBe(5);
    expect(v.crossCheck.present).toBe(4);
    expect(v.crossCheck.missing).toEqual(["sw-b:original"]);
    expect(v.crossCheck.unreferenced).toEqual(["stray:key"]);
    expect(v.crossCheck.shaDiffersFromMetadata).toEqual([]);
  });

  it("is deterministic and does not mutate its inputs", async () => {
    const { dbRaw, blobs } = await sample();
    const snapshot = blobs.map((b) => Array.from(b.data));
    const a = await buildBackup({ createdAt: "t", origin: "o", dbRaw, blobs });
    const b = await buildBackup({ createdAt: "t", origin: "o", dbRaw, blobs });
    expect(await sha256Hex(a.bytes)).toBe(await sha256Hex(b.bytes));
    expect(blobs.map((x) => Array.from(x.data))).toEqual(snapshot);
  });

  it("detects a tampered binary, a tampered database and a truncated archive", async () => {
    const { dbRaw, blobs } = await sample();
    const { bytes } = await buildBackup({ createdAt: "t", origin: "o", dbRaw, blobs });

    const evil = new Uint8Array(bytes);
    const z = zipRead(evil);
    const blob = z.entries.get("blobs/0001.bin")!;
    blob[5] = (blob[5]! ^ 0xff) & 0xff; // subarray view: mutates the copy
    const v1 = await verifyBackup(evil);
    expect(v1.ok).toBe(false);
    expect(v1.errors.some((e) => e.includes("CRC"))).toBe(true);
    expect(v1.errors.some((e) => e.includes("SHA-256"))).toBe(true);

    const evil2 = new Uint8Array(bytes);
    const db2 = zipRead(evil2).entries.get("database.json")!;
    db2[3] = db2[3]! ^ 1;
    expect((await verifyBackup(evil2)).ok).toBe(false);

    const v3 = await verifyBackup(bytes.subarray(0, bytes.length - 40));
    expect(v3.ok).toBe(false);
    expect(v3.errors.length).toBeGreaterThan(0);

    const v4 = await verifyBackup(new TextEncoder().encode("not a zip"));
    expect(v4.ok).toBe(false);
  });

  it("flags metadata/binary SHA mismatch and IndexedDB↔memory conflicts as warnings", async () => {
    const { dbRaw, blobs } = await sample();
    const changed = blobs.map((b) =>
      b.key === "sw-a:modified"
        ? { ...b, data: bytesOf(4096, 77), conflict: true, source: "both" as const }
        : b,
    );
    const { bytes } = await buildBackup({ createdAt: "t", origin: "o", dbRaw, blobs: changed });
    const v = await verifyBackup(bytes);
    expect(v.ok).toBe(true); // the archive itself is intact
    expect(v.crossCheck.shaDiffersFromMetadata).toEqual(["sw-a:modified"]);
    expect(v.warnings.some((w) => w.includes("اختلاف بين IndexedDB"))).toBe(true);
  });

  it("handles an empty browser (no database, no files) without failing", async () => {
    const { bytes, manifest } = await buildBackup({
      createdAt: "t",
      origin: "o",
      dbRaw: null,
      blobs: [],
    });
    expect(manifest.database.present).toBe(false);
    const v = await verifyBackup(bytes);
    expect(v.ok).toBe(true);
    expect(v.files.total).toBe(0);
  });

  it("keeps an unparsable database string untouched (still exported, flagged)", async () => {
    const { bytes } = await buildBackup({
      createdAt: "t",
      origin: "o",
      dbRaw: "{broken",
      blobs: [],
    });
    const v = await verifyBackup(bytes);
    expect(v.ok).toBe(false);
    expect(new TextDecoder().decode(zipRead(bytes).entries.get("database.json"))).toBe("{broken");
  });

  it("zip writer/reader handles UTF-8 names and empty files", () => {
    const z = zipRead(
      zipStore([
        { name: "a/ملف.bin", data: new Uint8Array(0) },
        { name: "b.bin", data: Uint8Array.of(1, 2, 3) },
      ]),
    );
    expect(z.crcErrors).toEqual([]);
    expect([...z.entries.keys()]).toEqual(["a/ملف.bin", "b.bin"]);
  });

  it("storage read helpers never write to localStorage", async () => {
    const setSpy = vi.spyOn(Storage.prototype, "setItem");
    const delSpy = vi.spyOn(Storage.prototype, "removeItem");
    localStorage.setItem("ecu-master-lab-db-v1", '{"x": 1}');
    setSpy.mockClear();
    expect(ecuStorageService.readRawDatabase()).toBe('{"x": 1}');
    await ecuStorageService.exportAllBlobs();
    expect(setSpy).not.toHaveBeenCalled();
    expect(delSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem("ecu-master-lab-db-v1")).toBe('{"x": 1}');
    setSpy.mockRestore();
    delSpy.mockRestore();
  });
});
