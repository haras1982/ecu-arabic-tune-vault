/**
 * Compatibility & verification engine — SEPARATE from byte comparison.
 *
 * Comparison answers "how do two files differ". Compatibility answers "may this new file be processed
 * against this reference, and on what evidence". Each level is judged on its own:
 *   pass    = positive evidence of a match
 *   fail    = evidence against, or a policy violation (gating levels force overall "rejected")
 *   unknown = no evidence either way (never treated as a pass)
 *
 * Overall verdict:
 *   rejected    — any gating fail (policy, missing proven profile when required, content mismatch in maps)
 *   compatible  — all gating levels pass AND no non-gating fail AND no "unknown" on a required level
 *   conditional — gating levels pass but something still needs confirmation (unknowns / non-gating fails)
 *   unknown     — not enough to decide (e.g. reference bytes unavailable)
 *
 * Nothing here produces a modified file; that stays in ecuTransferEngine via evaluateTransfer.
 */
import type {
  CompatLevel,
  CompatResult,
  EcuType,
  ProcessingProfile,
  ReferenceFile,
  SoftwareRecord,
} from "./ecuTypes";
import { compareToReference, countDifferingBytes, modificationPolicy } from "./ecuProcessingEngine";
import { extractIdentifiers } from "./ecuIdentify";
import { profilesFor, selfTestRules, validateProfileShape } from "./ecuTransferEngine";
import { verifyRule } from "./ecuChecksum";

export interface CompatInput {
  /** The new file being judged. */
  input: Uint8Array;
  inputName: string;
  /** Reference original bytes (if available in this session). */
  reference?: Uint8Array | undefined;
  referenceMeta: ReferenceFile | { sha256: string; sizeBytes: number; status?: undefined } | null;
  record: SoftwareRecord;
  ecu: EcuType;
  profiles: ProcessingProfile[];
  /** Tag/notes describing the intended modification (for the policy gate). */
  intentTag: string;
  intentNotes?: string;
}

const H = (n: number) => "0x" + n.toString(16).toUpperCase();
const up = (s: string) => s.trim().toUpperCase();

function setRelation(a: string[], b: string[]): "equal" | "overlap" | "disjoint" | "unknown" {
  if (!a.length || !b.length) return "unknown";
  const A = new Set(a.map(up));
  const B = new Set(b.map(up));
  const inter = [...A].filter((x) => B.has(x));
  if (!inter.length) return "disjoint";
  return A.size === B.size && inter.length === A.size ? "equal" : "overlap";
}

function readField(
  data: Uint8Array,
  f: { offset: number; length: number; encoding: "ascii" | "hex" },
): string | null {
  if (f.offset < 0 || f.length <= 0 || f.offset + f.length > data.length) return null;
  const b = data.subarray(f.offset, f.offset + f.length);
  return f.encoding === "hex"
    ? Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")
    : new TextDecoder("latin1").decode(b).replace(/[\0\s]+$/g, "");
}

export function evaluateCompatibility(x: CompatInput): CompatResult {
  const levels: CompatLevel[] = [];
  const add = (
    id: string,
    label: string,
    status: CompatLevel["status"],
    detail: string,
    gating = false,
  ) => levels.push({ id, label, status, detail, gating });

  const inIds = extractIdentifiers(x.inputName, x.input, [x.ecu]);
  const inSw = inIds
    .filter((i) => i.kind === "software" && i.source !== "file-name")
    .map((i) => i.value);
  const inEcu = inIds.filter((i) => i.kind === "ecu-code").map((i) => i.value);
  const inMcu = inIds
    .filter((i) => i.kind === "mcu" && i.source !== "file-name")
    .map((i) => i.value);
  const refIds = x.reference
    ? extractIdentifiers(x.record.original?.fileName ?? "ref", x.reference, [x.ecu])
    : [];
  const refSw = refIds
    .filter((i) => i.kind === "software" && i.source !== "file-name")
    .map((i) => i.value);
  const refEcu = refIds.filter((i) => i.kind === "ecu-code").map((i) => i.value);
  const refMcu = refIds
    .filter((i) => i.kind === "mcu" && i.source !== "file-name")
    .map((i) => i.value);

  // 1. ECU type (gating). A dump carries both the short family ("EDC17") and the full code ("EDC17_C57");
  //    require that at least one extracted code resolves to the type's full code, and none contradicts it.
  const normCode = (c: string) => up(c).replace(/[^A-Z0-9]/g, "");
  const target = normCode(x.ecu.code);
  const full = inEcu.filter((c) => normCode(c).length >= target.length); // candidates specific enough to compare
  const ecuStatus =
    inEcu.length === 0
      ? "unknown"
      : full.length === 0
        ? "unknown" // only the short family present → not decisive
        : full.every((c) => normCode(c) === target)
          ? "pass"
          : "fail";
  add(
    "ecu",
    "نوع ECU",
    ecuStatus,
    inEcu.length
      ? `الملف: ${[...new Set(inEcu)].join(", ")} · النوع: ${x.ecu.code}`
      : "لم يُعثر على رمز ECU داخل محتوى الملف.",
    true,
  );

  // 2. MCU / processor
  const mcuStatus =
    inMcu.length && (refMcu.length || x.ecu.mcu)
      ? inMcu.some((m) => up(x.ecu.mcu).includes(up(m)) || refMcu.map(up).includes(up(m)))
        ? "pass"
        : "fail"
      : "unknown";
  add(
    "mcu",
    "المعالج (MCU)",
    mcuStatus,
    inMcu.length
      ? `الملف: ${inMcu.join(", ")} · النوع: ${x.ecu.mcu || "—"}`
      : "لم يُعثر على توقيع المعالج في المحتوى.",
  );

  // Profile lookup (needed by the documented-field levels below).
  const matchedProfiles = profilesFor(x.profiles, x.record, x.ecu);
  const prof = matchedProfiles.length === 1 ? matchedProfiles[0] : undefined;
  const idLevel = (kind: "hardware" | "calibration", id: string, label: string) => {
    const fields = (prof?.identityFields ?? []).filter((f) => f.kind === kind && f.source.trim());
    if (!fields.length || !x.reference) {
      add(
        id,
        label,
        "unknown",
        !fields.length
          ? "لا يوجد موضع موثّق لهذا المعرّف في ملف القواعد؛ لا يُخمّن."
          : "بيانات المرجع غير متوفرة للمقارنة.",
      );
      return;
    }
    const rows = fields.map((f) => ({
      f,
      a: readField(x.input, f),
      b: readField(x.reference as Uint8Array, f),
    }));
    const bad = rows.filter((r) => r.a === null || r.b === null || r.a !== r.b);
    const detail = rows
      .map(
        (r) =>
          `${r.f.label} @${H(r.f.offset)}: الملف=${r.a ?? "خارج النطاق"} · المرجع=${r.b ?? "خارج النطاق"}`,
      )
      .join(" | ");
    add(id, label, bad.length ? "fail" : "pass", detail, true);
  };
  idLevel("hardware", "hardware", "معرّف العتاد (Hardware ID)");

  // 4. Software ID (gating). Dumps can carry several SW strings (e.g. an identity-block SW plus sub-component SWs).
  //    equal → pass; disjoint → fail; overlap (some match, some differ) → cannot confirm equality → unknown (conditional).
  const recSw = [x.record.softwareNumber];
  const rel = inSw.length ? setRelation(inSw, refSw.length ? refSw : recSw) : "unknown";
  const swStatus = rel === "equal" ? "pass" : rel === "disjoint" ? "fail" : "unknown";
  const swNote =
    rel === "overlap"
      ? " (تطابق جزئي: بعض الأرقام مشتركة وبعضها مختلف — لا يمكن تأكيد التطابق الكامل)"
      : "";
  add(
    "software",
    "رقم Software",
    swStatus,
    (inSw.length
      ? `الملف: ${[...new Set(inSw)].join(", ")} · المرجع: ${[...new Set(refSw.length ? refSw : recSw)].join(", ")}`
      : "لم يُعثر على رقم Software داخل محتوى الملف (الاسم وحده لا يكفي).") + swNote,
    true,
  );

  // 5. Calibration ID — only from a documented location
  idLevel("calibration", "calibration", "معرّف المعايرة (Calibration ID)");

  // 6. Size (gating)
  const sizeStatus = x.referenceMeta
    ? x.input.length === x.referenceMeta.sizeBytes
      ? "pass"
      : "fail"
    : "unknown";
  add(
    "size",
    "حجم الملف",
    sizeStatus,
    x.referenceMeta
      ? `${x.input.length.toLocaleString("en")} / ${x.referenceMeta.sizeBytes.toLocaleString("en")} بايت`
      : "لا يوجد مرجع للمقارنة.",
    true,
  );

  // 7. Calibration content vs reference (gating): only meaningful with a profile + reference bytes
  const matched = profilesFor(x.profiles, x.record, x.ecu);
  const profile = matched.length === 1 ? matched[0] : undefined;
  if (x.reference && profile && x.input.length === x.reference.length) {
    const shapeErr = validateProfileShape(profile, x.input.length);
    if (shapeErr.length)
      add(
        "calibration-regions",
        "مناطق المعايرة المعرّفة",
        "fail",
        "ملف القواعد غير مكتمل: " + shapeErr.slice(0, 2).join(" | "),
        true,
      );
    else {
      let diff = 0;
      let first = -1;
      for (const r of profile.calibrationRegions)
        for (let i = r.start; i < r.end; i++)
          if (x.input[i] !== x.reference[i]) {
            diff++;
            if (first < 0) first = i;
          }
      add(
        "calibration-regions",
        "محتوى مناطق المعايرة مقابل المرجع",
        diff === 0 ? "pass" : "fail",
        diff === 0
          ? "مناطق المعايرة مطابقة للأصلي المرجعي."
          : `${diff} بايت مختلف داخل مناطق المعايرة (أول إزاحة ${H(first)}).`,
        true,
      );
    }
  } else {
    add(
      "calibration-regions",
      "مناطق المعايرة المعرّفة",
      "unknown",
      !profile
        ? "لا يوجد ملف قواعد واحد موثّق لهذا ECU/Software."
        : "بيانات المرجع غير متوفرة للمقارنة بالبايت.",
    );
  }

  // 8. Checksum validity under documented rules: rules must reproduce the REAL reference's stored values,
  //    and the new file's stored values must then validate. No rules / no reference → unknown.
  if (prof && prof.checksumRules.length && x.reference) {
    const proof = selfTestRules(prof, [{ label: "المرجع", data: x.reference }]);
    const refBad = proof.filter((c) => c.status === "fail");
    if (refBad.length)
      add(
        "checksum",
        "صلاحية Checksum (قواعد موثّقة)",
        "fail",
        "القواعد لا تُعيد إنتاج القيم المخزنة في المرجع الحقيقي: " +
          refBad.map((c) => c.label).join("، "),
        true,
      );
    else if (x.input.length !== x.reference.length)
      add("checksum", "صلاحية Checksum (قواعد موثّقة)", "unknown", "اختلاف الحجم يمنع الفحص.");
    else {
      const inBad = prof.checksumRules.filter((r) => !verifyRule(r, x.input).ok);
      add(
        "checksum",
        "صلاحية Checksum (قواعد موثّقة)",
        inBad.length ? "fail" : "pass",
        inBad.length
          ? `القيم المخزنة في الملف لا تطابق الحساب: ${inBad.map((r) => r.label).join("، ")}`
          : `القواعد (${prof.checksumRules.length}) أُعيد إنتاجها على المرجع وتطابق الملف الجديد.`,
        true,
      );
    }
  } else {
    add(
      "checksum",
      "صلاحية Checksum (قواعد موثّقة)",
      "unknown",
      "لا توجد قواعد Checksum موثّقة أو لا يوجد مرجع.",
    );
  }

  // 9. Valid processing rules present (gating when processing is the goal)
  add(
    "rules",
    "قواعد معالجة صالحة ومثبتة",
    profile ? "pass" : "unknown",
    profile
      ? `"${profile.name}" — المصدر: ${profile.source || "غير محدد"}`
      : matched.length > 1
        ? "أكثر من ملف قواعد لنفس ECU/Software."
        : "لا يوجد ملف قواعد.",
    false,
  );

  // 10. Safety policy (gating) — tag + notes + identifiers in the file name
  const pol = modificationPolicy(x.intentTag + " " + x.inputName, x.intentNotes ?? "");
  add(
    "policy",
    "سياسة السلامة",
    pol.allowed ? "pass" : "fail",
    pol.allowed ? "لا مؤشر على تعطيل أنظمة الانبعاثات/السلامة/التشخيص." : pol.reason,
    true,
  );

  // ---- Verdict ----
  const gatingFail = levels.some((l) => l.gating && l.status === "fail");
  const anyFail = levels.some((l) => l.status === "fail");
  const requiredUnknown = levels.some((l) => l.gating && l.status === "unknown");
  let verdict: CompatResult["verdict"];
  if (gatingFail) verdict = "rejected";
  else if (requiredUnknown) verdict = anyFail ? "rejected" : "unknown";
  else if (anyFail || levels.some((l) => l.status === "unknown")) verdict = "conditional";
  else verdict = "compatible";

  const summary =
    verdict === "rejected"
      ? "مرفوض: " +
        (levels.find((l) => l.gating && l.status === "fail")?.detail ??
          levels.find((l) => l.status === "fail")?.detail ??
          "")
      : verdict === "compatible"
        ? "متوافق وفق الأدلة المتوفرة (لا يعني اعتماد سلامة المعايرة على السيارة)."
        : verdict === "conditional"
          ? "يحتاج تحقق إضافي قبل أي معالجة."
          : "الأدلة غير كافية لاتخاذ قرار.";

  return { verdict, levels, summary };
}

/** Convenience: overall verdict only. */
export function compatVerdict(x: CompatInput): CompatResult["verdict"] {
  return evaluateCompatibility(x).verdict;
}

export { countDifferingBytes, compareToReference };
