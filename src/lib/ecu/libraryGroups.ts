import type { EcuType, SoftwareRecord } from "@/services/ecuTypes";

export const NO_BRAND = "";

/** Common vehicle brands offered in the brand dropdown. */
export const KNOWN_BRANDS = [
  "Volkswagen",
  "Audi",
  "Seat",
  "Skoda",
  "BMW",
  "Mercedes-Benz",
  "Renault",
  "Peugeot",
  "Citroën",
  "Ford",
  "Opel",
  "Fiat",
  "Toyota",
  "Hyundai",
  "Kia",
  "Nissan",
] as const;

/** Case-, accent- and whitespace-insensitive comparison key for a brand. */
export const brandKey = (b: string): string =>
  b
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Canonical spelling: a known brand's official spelling, otherwise the trimmed input with single spaces. */
export function normalizeBrand(input: string | undefined): string {
  const t = (input ?? "").replace(/\s+/g, " ").trim();
  if (!t) return NO_BRAND;
  return KNOWN_BRANDS.find((k) => brandKey(k) === brandKey(t)) ?? t;
}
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
  const seen = new Map<string, string>(); // brandKey -> display spelling (first seen)
  for (const s of software) {
    const ecu = ecuTypes.find((e) => e.id === s.ecuTypeId);
    const canon = normalizeBrand(s.brand);
    const bk = brandKey(canon);
    if (!seen.has(bk)) seen.set(bk, canon);
    const b = seen.get(bk) ?? canon;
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
