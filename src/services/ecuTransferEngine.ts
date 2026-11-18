/**
 * Rule-based modification transfer.
 *
 * Moves the original→modified calibration changes of a library reference pair onto a NEW file, using a
 * processing profile defined from the UI (calibration regions, identity regions, checksum rules).
 * Fail-closed: every check must pass, otherwise nothing is produced. Each check carries a reason for the UI.
 *
 * What this proves: the new file is byte-identical to the reference original inside every documented
 * calibration/identity region, the changes stay inside those regions, and every checksum rule — first
 * proven against the real reference files — validates on the output.
 * What it does NOT prove: that the calibration is safe to drive, or that the profile definitions are correct
 * for the vehicle. That remains a professional responsibility.
 */
import {
  computeChecksum,
  overlaps,
  readStoredChecksum,
  storeRange,
  validateRuleShape,
  verifyRule,
  writeStoredChecksum,
  hex,
  checksumSize,
  CHECKSUM_ALGORITHMS,
} from "./ecuChecksum";
import type {
  ByteRange,
  EcuType,
  ProcessingProfile,
  SoftwareRecord,
  TransferCheck,
} from "./ecuTypes";

type Sha = (d: Uint8Array) => Promise<string>;
type Policy = (
  tag: string,
  notes?: string,
) => { allowed: false; reason: string } | { allowed: true };

export interface TransferOutput {
  data: Uint8Array;
  sha256: string;
  bytesFromModified: number;
  changedOffsets: number[];
  checksumsWritten: { ruleId: string; label: string; value: string }[];
  /** true when the new file was identical to the reference original (output then equals the library modified file). */
  identicalToLibraryModified: boolean;
}

export interface TransferDecision {
  allowed: boolean;
  mode: "copy" | "transfer";
  checks: TransferCheck[];
  profile?: ProcessingProfile;
  output?: TransferOutput;
}

const H = (n: number) => "0x" + n.toString(16).toUpperCase();
const up = (s: string) => s.trim().toUpperCase();

export function profilesFor(
  profiles: ProcessingProfile[],
  record: SoftwareRecord,
  ecu: EcuType,
): ProcessingProfile[] {
  return profiles.filter(
    (p) =>
      p.ecuTypeId === ecu.id && p.softwareNumbers.some((n) => up(n) === up(record.softwareNumber)),
  );
}

function inRanges(i: number, ranges: ByteRange[]): boolean {
  for (const r of ranges) if (i >= r.start && i < r.end) return true;
  return false;
}

function countDiffIn(
  a: Uint8Array,
  b: Uint8Array,
  ranges: ByteRange[],
): { count: number; first: number | null } {
  let count = 0;
  let first: number | null = null;
  for (const r of ranges)
    for (let i = r.start; i < r.end; i++)
      if (a[i] !== b[i]) {
        count++;
        if (first === null) first = i;
      }
  return { count, first };
}

/** Structural validation of a profile against a file size (no file content needed). */
export function validateProfileShape(p: ProcessingProfile, fileSize: number): string[] {
  const e: string[] = [];
  if (!p.softwareNumbers.length) e.push("لم تُحدد أرقام Software يغطيها الملف التعريفي");
  if (!p.calibrationRegions.length) e.push("لا توجد مناطق معايرة (خرائط) معرّفة");
  if (!p.checksumRules.length) e.push("لا توجد قواعد Checksum — لا يمكن إثبات سلامة الملف الناتج");
  if (!p.source.trim()) e.push("لم يُذكر مصدر التعريفات (Map pack / A2L / وثيقة)");
  const check = (r: ByteRange, what: string) => {
    if (
      !Number.isSafeInteger(r.start) ||
      !Number.isSafeInteger(r.end) ||
      r.start < 0 ||
      r.end > fileSize ||
      r.start >= r.end
    )
      e.push(
        `${what}: نطاق غير صالح ${H(r.start)}–${H(r.end)} لملف حجمه ${fileSize.toLocaleString("en")} بايت`,
      );
  };
  p.calibrationRegions.forEach((r) => check(r, `منطقة المعايرة "${r.label}"`));
  p.identityRegions.forEach((r) => check(r, `منطقة الهوية "${r.label}"`));
  const cal = [...p.calibrationRegions].sort((a, b) => a.start - b.start);
  for (let i = 1; i < cal.length; i++) {
    const a = cal[i - 1];
    const b = cal[i];
    if (a && b && overlaps(a, b)) e.push(`مناطق معايرة متداخلة: "${a.label}" و"${b.label}"`);
  }
  for (const id of p.identityRegions)
    for (const c of p.calibrationRegions)
      if (overlaps(id, c))
        e.push(`منطقة الهوية "${id.label}" تتداخل مع منطقة المعايرة "${c.label}"`);
  for (const rule of p.checksumRules) {
    validateRuleShape(rule, fileSize).forEach((x) => e.push(`Checksum "${rule.label}": ${x}`));
    const st = storeRange(rule);
    for (const c of p.calibrationRegions)
      if (overlaps(st, c))
        e.push(`موضع Checksum "${rule.label}" يقع داخل منطقة المعايرة "${c.label}"`);
  }
  return e;
}

/** Proves every checksum rule against REAL reference files (the stored value must already match). */
export function selfTestRules(
  p: ProcessingProfile,
  files: { label: string; data: Uint8Array }[],
): TransferCheck[] {
  const out: TransferCheck[] = [];
  for (const rule of p.checksumRules) {
    const size = checksumSize(rule);
    const results = files.map((f) => ({ f, r: verifyRule(rule, f.data) }));
    const ok = results.every((x) => x.r.ok);
    const detail = results
      .map((x) => `${x.f.label}: محسوب ${hex(x.r.computed, size)} / مخزن ${hex(x.r.stored, size)}`)
      .join(" · ");
    const weak =
      CHECKSUM_ALGORITHMS[rule.algorithm].strength === "weak"
        ? " (خوارزمية ضعيفة: احتمال التطابق بالصدفة أعلى)"
        : "";
    out.push({
      id: `cs-${rule.id}`,
      label: `Checksum "${rule.label}" — ${CHECKSUM_ALGORITHMS[rule.algorithm].label}`,
      status: ok ? "pass" : "fail",
      detail:
        (ok
          ? "القاعدة تُعيد إنتاج القيمة المخزنة. "
          : "القاعدة لا تطابق القيمة المخزنة — التعريف خاطئ أو الخوارزمية غير مناسبة. ") +
        detail +
        (ok ? weak : ""),
    });
  }
  return out;
}

export interface TransferInput {
  input: Uint8Array;
  original: Uint8Array;
  modified: Uint8Array;
  record: SoftwareRecord;
  ecu: EcuType;
  profiles: ProcessingProfile[];
  sha256: Sha;
  policy: Policy;
}

export async function evaluateTransfer(x: TransferInput): Promise<TransferDecision> {
  const { input, original, modified, record, ecu } = x;
  const checks: TransferCheck[] = [];
  const add = (id: string, label: string, ok: boolean | "info", detail: string) =>
    checks.push({ id, label, status: ok === "info" ? "info" : ok ? "pass" : "fail", detail });
  const [inputSha, oriSha, modSha] = await Promise.all([
    x.sha256(input),
    x.sha256(original),
    x.sha256(modified),
  ]);
  const mode: "copy" | "transfer" = inputSha === oriSha ? "copy" : "transfer";
  const fail = (): TransferDecision => ({
    allowed: false,
    mode,
    checks,
    ...(profile ? { profile } : {}),
  });

  // 1. Policy
  const pol = x.policy(record.modified?.tag ?? "", record.notes);
  add(
    "policy",
    "سياسة التعديل (انبعاثات/سلامة/تشخيص)",
    pol.allowed,
    pol.allowed ? "الوسم والملاحظات لا تشير إلى تعطيل أنظمة." : pol.reason,
  );

  // 2. Profile
  const matches = profilesFor(x.profiles, record, ecu);
  const profile = matches.length === 1 ? matches[0] : undefined;
  add(
    "profile",
    "ملف قواعد المعالجة",
    !!profile,
    profile
      ? `"${profile.name}" — المصدر: ${profile.source || "غير محدد"}`
      : matches.length
        ? `يوجد ${matches.length} ملفات قواعد لنفس ECU/Software — يجب أن يكون واحداً فقط.`
        : `لا يوجد ملف قواعد لـ ${ecu.code} / ${record.softwareNumber}. أضفه من صفحة "قواعد المعالجة" مع مناطق الخرائط وChecksum الموثقة.`,
  );
  if (profile) {
    const labels = [profile.name, ...profile.calibrationRegions.map((r) => r.label)].join(" ");
    const p2 = x.policy(labels);
    if (!p2.allowed) add("policy-profile", "سياسة مناطق المعايرة", false, p2.reason);
  }

  // 3. Reference integrity
  const refOk =
    !!record.original &&
    !!record.modified &&
    oriSha === record.original.sha256 &&
    modSha === record.modified.sha256;
  add(
    "reference",
    "سلامة ملفات المرجع",
    refOk,
    refOk
      ? "بصمات SHA-256 للأصلي والمعدّل المخزنين تطابق السجل."
      : "بيانات المرجع لا تطابق بصمات السجل أو ناقصة.",
  );

  // 4. Sizes
  const sizeOk = input.length === original.length && original.length === modified.length;
  add(
    "size",
    "تطابق الأحجام",
    sizeOk,
    `الجديد ${input.length.toLocaleString("en")} · الأصلي ${original.length.toLocaleString("en")} · المعدّل ${modified.length.toLocaleString("en")} بايت`,
  );

  if (!profile || !sizeOk || !refOk || !pol.allowed || checks.some((c) => c.status === "fail"))
    return fail();

  // 5. Profile shape
  const shape = validateProfileShape(profile, input.length);
  add(
    "profile-shape",
    "اكتمال وصحة التعريفات",
    shape.length === 0,
    shape.length
      ? shape.join(" | ")
      : `${profile.calibrationRegions.length} منطقة معايرة · ${profile.identityRegions.length} منطقة هوية · ${profile.checksumRules.length} قاعدة Checksum`,
  );
  if (shape.length) return fail();

  // 6. Checksum rules proven on real reference files, and valid on the new file as received
  checks.push(
    ...selfTestRules(profile, [
      { label: "الأصلي المرجعي", data: original },
      { label: "المعدّل المرجعي", data: modified },
    ]),
  );
  const onInput = profile.checksumRules.map((r) => ({ r, v: verifyRule(r, input) }));
  const inputCsOk = onInput.every((y) => y.v.ok);
  add(
    "cs-input",
    "Checksum الملف الجديد قبل المعالجة",
    inputCsOk,
    inputCsOk
      ? "كل القواعد صحيحة على الملف الجديد كما وصل — بنيته تطابق التعريفات."
      : "قواعد لا تطابق الملف الجديد: " +
          onInput
            .filter((y) => !y.v.ok)
            .map((y) => y.r.label)
            .join("، ") +
          " — الملف تالف أو من إصدار مختلف البنية.",
  );

  // 7. Modification scope
  const stores = profile.checksumRules.map(storeRange);
  const cal = profile.calibrationRegions;
  const modChanges: number[] = [];
  const outside: number[] = [];
  for (let i = 0; i < original.length; i++)
    if (original[i] !== modified[i] && !inRanges(i, stores)) {
      if (inRanges(i, cal)) modChanges.push(i);
      else outside.push(i);
    }
  const scopeOk = modChanges.length > 0 && outside.length === 0;
  add(
    "scope",
    "نطاق التعديل في المرجع",
    scopeOk,
    outside.length
      ? `${outside.length} بايت تعديل خارج مناطق المعايرة المعرّفة (أول إزاحة ${H(outside[0] ?? 0)}) — لا يمكن نقل تعديل غير موثّق.`
      : modChanges.length
        ? `${modChanges.length} بايت تعديل، كلها داخل مناطق المعايرة.`
        : "لا يوجد تعديل داخل مناطق المعايرة.",
  );

  if (modChanges.length) checks.push(...checksumRelevance(profile, original, modified, modChanges));

  // 8. New file must hold the reference original's calibration content exactly
  const calDiff = countDiffIn(input, original, cal);
  add(
    "cal-content",
    "محتوى خرائط الملف الجديد",
    calDiff.count === 0,
    calDiff.count === 0
      ? "مناطق المعايرة في الملف الجديد مطابقة بالبايت للأصلي المرجعي."
      : `${calDiff.count} بايت مختلف داخل مناطق المعايرة (أول إزاحة ${H(calDiff.first ?? 0)}) — المعايرة الأساسية مختلفة، والنقل قد يُنتج قيماً خاطئة.`,
  );

  // 9. Identity regions
  if (profile.identityRegions.length) {
    const idDiff = countDiffIn(input, original, profile.identityRegions);
    add(
      "identity",
      "مناطق الهوية",
      idDiff.count === 0,
      idDiff.count === 0
        ? "مناطق الهوية مطابقة للمرجع."
        : `${idDiff.count} بايت مختلف في مناطق الهوية (أول إزاحة ${H(idDiff.first ?? 0)}).`,
    );
  } else
    add(
      "identity",
      "مناطق الهوية",
      "info",
      "لم تُعرّف مناطق هوية؛ يعتمد التحقق على مناطق المعايرة وChecksum.",
    );

  // 10. Informational: where the new file differs from the reference
  let outsideDiff = 0;
  for (let i = 0; i < input.length; i++)
    if (input[i] !== original[i] && !inRanges(i, cal) && !inRanges(i, stores)) outsideDiff++;
  add(
    "foreign",
    "اختلافات الملف الجديد خارج الخرائط",
    "info",
    mode === "copy"
      ? "الملف الجديد مطابق للأصلي المرجعي بالكامل."
      : `${outsideDiff.toLocaleString("en")} بايت مختلف خارج مناطق المعايرة (مثل بيانات المركبة/الترميز) — تبقى كما هي في الناتج.`,
  );

  if (checks.some((c) => c.status === "fail")) return fail();

  // 11. Build output from the NEW file (never from the old modified file)
  const out = new Uint8Array(input);
  for (const i of modChanges) out[i] = modified[i] ?? 0;
  const written = profile.checksumRules.map((rule) => {
    const v = computeChecksum(rule, out);
    writeStoredChecksum(rule, out, v);
    return { ruleId: rule.id, label: rule.label, value: hex(v, checksumSize(rule)) };
  });

  // 12. Output verification
  const finalCs = profile.checksumRules.map((r) => verifyRule(r, out));
  const csOk = finalCs.every((v) => v.ok);
  add(
    "cs-output",
    "Checksum الملف الناتج",
    csOk,
    csOk
      ? "كل القواعد صحيحة على الناتج: " + written.map((w) => `${w.label}=${w.value}`).join("، ")
      : "قاعدة أو أكثر غير صحيحة بعد الكتابة (قواعد متعارضة).",
  );
  const calMatch = countDiffIn(out, modified, cal);
  add(
    "out-cal",
    "مطابقة الخرائط الناتجة للمعدّل المرجعي",
    calMatch.count === 0,
    calMatch.count === 0
      ? "مناطق المعايرة في الناتج مطابقة للمعدّل المرجعي."
      : `${calMatch.count} بايت غير مطابق.`,
  );
  const changed: number[] = [];
  let stray = 0;
  for (let i = 0; i < out.length; i++)
    if (out[i] !== input[i]) {
      changed.push(i);
      if (!inRanges(i, cal) && !inRanges(i, stores)) stray++;
    }
  add(
    "out-scope",
    "حدود التغيير في الناتج",
    stray === 0 && changed.length > 0,
    `${changed.length} بايت تغيّر عن الملف الجديد، ${stray} منها خارج الخرائط وChecksum.`,
  );
  const outSha = await x.sha256(out);
  if (mode === "copy")
    add(
      "copy-consistency",
      "اتساق القواعد مع المرجع",
      outSha === modSha,
      outSha === modSha
        ? "عند تطبيق القواعد على الأصلي نفسه نحصل على المعدّل المرجعي بالبايت — القواعد متسقة."
        : "تطبيق القواعد على الأصلي لا يُنتج المعدّل المرجعي — التعريفات ناقصة.",
    );
  // Cross-check in all modes: rules applied on the reference original must reproduce the reference modified exactly.
  if (mode === "transfer") {
    const replay = new Uint8Array(original);
    for (const i of modChanges) replay[i] = modified[i] ?? 0;
    for (const rule of profile.checksumRules)
      writeStoredChecksum(rule, replay, computeChecksum(rule, replay));
    const replayOk = (await x.sha256(replay)) === modSha;
    add(
      "replay",
      "إعادة إنتاج المرجع بالقواعد",
      replayOk,
      replayOk
        ? "تطبيق نفس القواعد على الأصلي المرجعي يعيد إنتاج المعدّل المرجعي بالبايت."
        : "القواعد لا تعيد إنتاج المعدّل المرجعي من الأصلي — يوجد تغيير غير مغطى بالتعريفات.",
    );
  }
  if (checks.some((c) => c.status === "fail")) return fail();

  return {
    allowed: true,
    mode,
    checks,
    profile,
    output: {
      data: out,
      sha256: outSha,
      bytesFromModified: modChanges.length,
      changedOffsets: changed.slice(0, 50),
      checksumsWritten: written,
      identicalToLibraryModified: outSha === modSha,
    },
  };
}

/**
 * Proves the checksum rules are relevant to THIS modification, not merely "a generic algorithm that happens to match":
 *  - every transferred byte must be covered by at least one rule's ranges;
 *  - at least one covering rule must have a stored value that CHANGED between the real reference original and
 *    modified files, and both stored values must equal the rule's computation (selfTestRules). A rule over an
 *    untouched area always "matches" and proves nothing.
 */
export function checksumRelevance(
  p: ProcessingProfile,
  original: Uint8Array,
  modified: Uint8Array,
  modChanges: number[],
): TransferCheck[] {
  const out: TransferCheck[] = [];
  const rules = p.checksumRules;
  const uncovered = modChanges.filter((i) => !rules.some((r) => inRanges(i, r.ranges)));
  out.push({
    id: "cs-coverage",
    label: "تغطية Checksum للتعديلات",
    status: modChanges.length && !uncovered.length ? "pass" : "fail",
    detail: !modChanges.length
      ? "لا توجد تعديلات لتغطيتها."
      : uncovered.length
        ? `${uncovered.length} بايت معدّل لا يغطيه أي Checksum (أول إزاحة ${H(uncovered[0] ?? 0)}) — لا يمكن إثبات سلامة الناتج.`
        : `كل ${modChanges.length} بايت معدّل يقع ضمن نطاق Checksum واحد على الأقل.`,
  });
  const covering = rules.filter((r) => modChanges.some((i) => inRanges(i, r.ranges)));
  const proven = covering.filter(
    (r) =>
      readStoredChecksum(r, original) !== readStoredChecksum(r, modified) &&
      verifyRule(r, original).ok &&
      verifyRule(r, modified).ok,
  );
  out.push({
    id: "cs-proof",
    label: "إثبات ملاءمة Checksum لهذا الملف",
    status: proven.length ? "pass" : "fail",
    detail: proven.length
      ? `القيمة المخزنة في ${proven.map((r) => `"${r.label}"`).join("، ")} تغيّرت بين الأصلي والمعدّل الحقيقيين وتطابق الحساب في الملفين — القاعدة هي فعلاً ما يحمي هذه البيانات.`
      : covering.length
        ? "القواعد التي تغطي التعديل لم تتغير قيمتها المخزنة بين الأصلي والمعدّل، فلا يوجد دليل أن الملف يستخدمها لحماية هذه البيانات."
        : "لا توجد قاعدة تغطي التعديل.",
  });
  return out;
}

/** Used by the profile editor: validates a profile against a record's real reference files without any new file. */
export function testProfileOnReference(
  p: ProcessingProfile,
  original: Uint8Array,
  modified: Uint8Array,
): TransferCheck[] {
  const checks: TransferCheck[] = [];
  const shape =
    original.length === modified.length
      ? validateProfileShape(p, original.length)
      : ["حجم الأصلي والمعدّل غير متطابق"];
  checks.push({
    id: "profile-shape",
    label: "اكتمال وصحة التعريفات",
    status: shape.length ? "fail" : "pass",
    detail: shape.join(" | ") || "التعريفات مكتملة.",
  });
  if (shape.length) return checks;
  checks.push(
    ...selfTestRules(p, [
      { label: "الأصلي", data: original },
      { label: "المعدّل", data: modified },
    ]),
  );
  const stores = p.checksumRules.map(storeRange);
  let inside = 0,
    outside = 0,
    first = -1;
  for (let i = 0; i < original.length; i++)
    if (original[i] !== modified[i] && !inRanges(i, stores)) {
      if (inRanges(i, p.calibrationRegions)) inside++;
      else {
        outside++;
        if (first < 0) first = i;
      }
    }
  checks.push({
    id: "scope",
    label: "تغطية فروقات المرجع",
    status: outside === 0 && inside > 0 ? "pass" : "fail",
    detail: outside
      ? `${outside} بايت تعديل خارج مناطق المعايرة (أول إزاحة ${H(first)}).`
      : `${inside} بايت تعديل داخل مناطق المعايرة.`,
  });
  const modChanges: number[] = [];
  for (let i = 0; i < original.length; i++)
    if (original[i] !== modified[i] && !inRanges(i, stores) && inRanges(i, p.calibrationRegions))
      modChanges.push(i);
  if (modChanges.length) checks.push(...checksumRelevance(p, original, modified, modChanges));
  const stored = p.checksumRules
    .map((r) => `${r.label}: ${hex(readStoredChecksum(r, modified), checksumSize(r))}`)
    .join("، ");
  if (stored)
    checks.push({
      id: "stored",
      label: "قيم Checksum المخزنة في المعدّل",
      status: "info",
      detail: stored,
    });
  return checks;
}
