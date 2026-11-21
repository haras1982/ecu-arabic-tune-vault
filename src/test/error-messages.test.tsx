import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  KNOWN_ERRORS,
  explain,
  explainDecision,
  explainOutcome,
  formatExplained,
} from "@/lib/ecu/errorMessages";
import { ErrorExplain } from "@/components/ecu/ErrorExplain";
import { analyzeBinary, buildTestBinary, matchAnalysis } from "@/services/ecuProcessingEngine";
import { seedDatabase } from "@/services/ecuStorageService";
import type { SoftwareRecord } from "@/services/ecuTypes";

const db = seedDatabase();
const ecu = db.ecuTypes[0]!;

describe("three-part error messages", () => {
  it("every known error has non-empty what / why / next in Arabic", () => {
    for (const e of Object.values(KNOWN_ERRORS)) {
      for (const part of [e.what, e.why, e.next]) {
        expect(part.trim().length).toBeGreaterThan(5);
        expect(part).toMatch(/[؀-ۿ]/);
      }
    }
  });

  it("covers the four requested error kinds", () => {
    expect(KNOWN_ERRORS["sw-not-found"].what).toContain("لم يُعثر على رقم البرنامج");
    expect(KNOWN_ERRORS["modified-incompatible"].what).toContain("غير متوافق");
    expect(KNOWN_ERRORS["duplicate-record"].what).toContain("مكرر");
    expect(KNOWN_ERRORS["no-profile"].what).toContain("لا توجد قاعدة معالجة");
  });

  it("explain() keeps what/next and replaces the cause when given", () => {
    const e = explain("duplicate-record", "الرقم 1037557102 مسجّل مسبقاً.");
    expect(e.why).toBe("الرقم 1037557102 مسجّل مسبقاً.");
    expect(e.what).toBe(KNOWN_ERRORS["duplicate-record"].what);
    expect(explain("duplicate-record", "  ").why).toBe(KNOWN_ERRORS["duplicate-record"].why);
    const t = formatExplained(e);
    expect(t.description).toContain("السبب:");
    expect(t.description).toContain("الإجراء التالي:");
  });

  it("explainOutcome: file with no software number → sw-not-found", async () => {
    const data = new Uint8Array(4096);
    for (let i = 0; i < data.length; i++) data[i] = (i * 37 + 11) & 0xff;
    const a = await analyzeBinary("blank.bin", data, db.ecuTypes);
    expect(a.readable).toBe(true);
    const out = matchAnalysis(a, db.software, db.ecuTypes, () => true);
    expect(explainOutcome(out)).toEqual(KNOWN_ERRORS["sw-not-found"]);
  });

  it("explainOutcome: erased (all 0xFF) file → invalid-file with the engine's cause", async () => {
    const a = await analyzeBinary("erased.bin", new Uint8Array(4096).fill(0xff), db.ecuTypes);
    const e = explainOutcome(matchAnalysis(a, db.software, db.ecuTypes, () => true));
    expect(e?.what).toBe(KNOWN_ERRORS["invalid-file"].what);
    expect(e?.why).toContain("0xFF");
  });

  it("explainOutcome: unknown software number → sw-not-in-library", async () => {
    const data = buildTestBinary(ecu.code, "1037999999", 4096);
    const a = await analyzeBinary("x.bin", data, db.ecuTypes);
    const out = matchAnalysis(a, [], db.ecuTypes, () => true);
    expect(out.kind).toBe("B");
    expect(explainOutcome(out)).toEqual(KNOWN_ERRORS["sw-not-in-library"]);
  });

  it("explainDecision: missing profile → no-profile, two profiles → multiple-profiles", () => {
    const rec = { softwareNumber: "1037557102" } as SoftwareRecord;
    const dec = { allowed: false, checks: [], mode: "transfer" } as never;
    expect(explainDecision(dec, rec, 0)).toEqual(KNOWN_ERRORS["no-profile"]);
    expect(explainDecision(dec, rec, 2)).toEqual(KNOWN_ERRORS["multiple-profiles"]);
    expect(explainDecision(null, rec, 1)).toEqual(KNOWN_ERRORS["reference-missing"]);
  });

  it("ErrorExplain renders what, cause and next step", () => {
    render(<ErrorExplain error={KNOWN_ERRORS["no-profile"]} />);
    const box = screen.getByTestId("error-explain");
    expect(box.textContent).toContain(KNOWN_ERRORS["no-profile"].what);
    expect(box.textContent).toContain("السبب:");
    expect(box.textContent).toContain("الإجراء التالي:");
  });
});
