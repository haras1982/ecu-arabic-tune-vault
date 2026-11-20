import type { EcuType, SoftwareRecord } from "@/services/ecuTypes";

export const NO_BRAND = "";
export const UNKNOWN_ECU = "?";

export interface EcuGroup {
  ecuCode: string;
  records: SoftwareRecord[];
}
export interface ManufacturerGroup {
  manufacturer: string;
  ecus: EcuGroup[];
}
export interface BrandGroup {
  /** Empty string = records without a brand (legacy). */
  brand: string;
  manufacturers: ManufacturerGroup[];
}

/** Browse order: brand → manufacturer → ECU code → file (record). Legacy records without a brand go last. */
export function groupLibrary(software: SoftwareRecord[], ecuTypes: EcuType[]): BrandGroup[] {
  const brands = new Map<string, Map<string, Map<string, SoftwareRecord[]>>>();
  for (const s of software) {
    const ecu = ecuTypes.find((e) => e.id === s.ecuTypeId);
    const b = s.brand?.trim() ?? NO_BRAND;
    const m = ecu?.manufacturer ?? UNKNOWN_ECU;
    const c = ecu?.code ?? UNKNOWN_ECU;
    const bm = brands.get(b) ?? new Map();
    const mm = bm.get(m) ?? new Map();
    const list = mm.get(c) ?? [];
    list.push(s);
    mm.set(c, list);
    bm.set(m, mm);
    brands.set(b, bm);
  }
  const cmp = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
  return [...brands.entries()]
    .sort(([a], [b]) => (a === NO_BRAND ? 1 : b === NO_BRAND ? -1 : cmp(a, b)))
    .map(([brand, ms]) => ({
      brand,
      manufacturers: [...ms.entries()]
        .sort(([a], [b]) => cmp(a, b))
        .map(([manufacturer, cs]) => ({
          manufacturer,
          ecus: [...cs.entries()]
            .sort(([a], [b]) => cmp(a, b))
            .map(([ecuCode, records]) => ({ ecuCode, records })),
        })),
    }));
}
