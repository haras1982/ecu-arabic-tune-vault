import { describe, expect, it } from "vitest";
import { brandKey, groupLibrary, normalizeBrand } from "@/lib/ecu/libraryGroups";
import type { EcuType, SoftwareRecord } from "@/services/ecuTypes";

const ecu = (id: string, code: string, manufacturer: string): EcuType => ({
  id,
  code,
  manufacturer,
  mcu: "",
  expectedSizeBytes: 0,
  notes: "",
});
const rec = (id: string, ecuTypeId: string, brand?: string): SoftwareRecord => ({
  id,
  softwareNumber: id,
  ecuTypeId,
  original: null,
  modified: null,
  notes: "",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...(brand ? { brand } : {}),
});

describe("groupLibrary", () => {
  const ecus = [ecu("e1", "EDC17C46", "Bosch"), ecu("e2", "SID206", "Continental")];
  it("orders brand → manufacturer → ECU code → record, legacy (no brand) last", () => {
    const g = groupLibrary(
      [
        rec("a", "e1"),
        rec("b", "e2", "Volkswagen"),
        rec("c", "e1", "Volkswagen"),
        rec("d", "e1", "BMW"),
      ],
      ecus,
    );
    expect(g.map((x) => x.brand)).toEqual(["BMW", "Volkswagen", ""]);
    const vw = g[1]!;
    expect(vw.manufacturers.map((m) => m.manufacturer)).toEqual(["Bosch", "Continental"]);
    expect(vw.manufacturers[0]!.ecus[0]!.ecuCode).toBe("EDC17C46");
    expect(vw.manufacturers[0]!.ecus[0]!.records.map((r) => r.id)).toEqual(["c"]);
  });
  it("keeps legacy records without a brand and loses none", () => {
    const g = groupLibrary([rec("a", "e1"), rec("x", "missing")], ecus);
    const all = g.flatMap((b) => b.manufacturers.flatMap((m) => m.ecus.flatMap((e) => e.records)));
    expect(all).toHaveLength(2);
    expect(g).toHaveLength(1);
    expect(g[0]!.brand).toBe("");
  });

  it("merges brands that differ only by case, accents or spacing", () => {
    const g = groupLibrary(
      [
        rec("a", "e1", "volkswagen"),
        rec("b", "e1", "VOLKSWAGEN "),
        rec("c", "e1", "Citroen"),
        rec("d", "e1", "Citroën"),
        rec("e", "e1", "my  brand"),
        rec("f", "e1", "My Brand"),
      ],
      ecus,
    );
    expect(g.map((x) => x.brand)).toEqual(["Citroën", "my brand", "Volkswagen"]);
  });
  it("normalizeBrand uses the official spelling for known brands", () => {
    expect(normalizeBrand("  mercedes-benz ")).toBe("Mercedes-Benz");
    expect(normalizeBrand("citroen")).toBe("Citroën");
    expect(normalizeBrand("  ")).toBe("");
    expect(brandKey("SKODA")).toBe(brandKey("Skoda"));
  });
});
