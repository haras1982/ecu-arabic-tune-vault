/**
 * Content-based identifier extraction with provenance.
 *
 * Every identifier carries its byte offset, how it was found, and a confidence level. Nothing here
 * assigns a *functional* meaning to a file region — it only classifies strings/patterns whose format
 * is publicly known (Bosch software numbers, EDC/MED code strings, TriCore MCU signatures). Values whose
 * role cannot be proven are reported as "unknown-label", never guessed into a hardware/calibration ID.
 */
import type { BinAnalysis, EcuType, ExtractedIdentifier, FileIdentitySummary } from "./ecuTypes";
import { analyzeBinary, extractAsciiStrings, sha256Hex } from "./ecuProcessingEngine";

/** Bosch software-number families. 10SWxxxxxx[suffix]; 103/1037xxxxxx.
 * Group 3: a 1037xxxxxx number glued to its version token (e.g. 10375571021200D00N → 1037557102);
 * only when exactly 4 digits then a letter follow, so longer pure-digit runs are still rejected. */
const SW_RE =
  /(?<![0-9A-Z])(10[0-9]{2}[0-9]{6})(?![0-9])|(?<![0-9A-Z])([0-9]{2}SW[0-9]{6}[0-9A-Z]{0,8})|(?<![0-9])(1037[0-9]{6})(?=[0-9]{4}[A-Z])/gi;
/** Bosch startup-block MCU label: "ME(D)/EDC17 SB_Vxx.xx.xx/1793". */
const SB_MCU_RE = /SB_V[0-9.]+\/(17[0-9]{2})(?![0-9])/gi;
/** Bosch project/code strings, e.g. "EDC17_C57", "EDC17C57", "MED17.5.25". */
const CODE_RE = /\b((?:EDC|MED|MED?G?|MG|MD)1[0-9](?:[._][0-9A-Z]+)*|EDC1[0-9][._]?C[0-9]{2})\b/gi;
/** VAG hardware/part style numbers sometimes present, e.g. "03L906018AB". Reported low-confidence unless validated. */
const VAG_HW_RE = /\b([0-9][0-9A-Z]{2}[0-9]{3}[0-9]{3}[A-Z]{0,2})\b/g;

const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");

function pushUnique(map: Map<string, ExtractedIdentifier>, id: ExtractedIdentifier) {
  const key = `${id.kind}:${id.value}:${id.offset ?? "name"}`;
  if (!map.has(key)) map.set(key, id);
}

/**
 * Extracts identifiers from raw bytes. `knownEcus` is used only to confirm that an ECU code string
 * matches a type the user has defined (raising confidence), never to invent one.
 */
export function extractIdentifiers(
  fileName: string,
  data: Uint8Array,
  knownEcus: EcuType[],
): ExtractedIdentifier[] {
  const map = new Map<string, ExtractedIdentifier>();
  const text = new TextDecoder("latin1").decode(data);

  // Software numbers (content) — record each offset.
  for (const m of text.matchAll(SW_RE)) {
    const value = (m[1] ?? m[2] ?? m[3] ?? "").toUpperCase();
    if (value)
      pushUnique(map, {
        kind: "software",
        value,
        offset: m.index ?? null,
        source: "content-string",
        confidence: "high",
        note: "رقم Software بصيغة Bosch معروفة داخل المحتوى",
      });
  }
  // ECU code strings.
  const knownCodes = new Set(knownEcus.map((e) => norm(e.code)));
  for (const m of text.matchAll(CODE_RE)) {
    const value = (m[1] ?? "").toUpperCase();
    if (!value) continue;
    const known = knownCodes.has(norm(value));
    pushUnique(map, {
      kind: "ecu-code",
      value,
      offset: m.index ?? null,
      source: "content-string",
      confidence: known ? "high" : "medium",
      note: known
        ? "رمز ECU يطابق نوعاً معرّفاً في المكتبة"
        : "سلسلة تطابق صيغة رمز ECU؛ غير مسجّلة كنوع بعد",
    });
  }
  // MCU from startup-block label (content, high confidence).
  for (const m of text.matchAll(SB_MCU_RE)) {
    const value = `TC${m[1] ?? ""}`;
    pushUnique(map, {
      kind: "mcu",
      value,
      offset: m.index ?? null,
      source: "content-pattern",
      confidence: "high",
      note: "توقيع المعالج من كتلة الإقلاع (SB_V…/17xx)",
    });
  }
  // VAG hardware-style numbers — low confidence, explicitly not proven.
  for (const m of text.matchAll(VAG_HW_RE)) {
    const value = (m[1] ?? "").toUpperCase();
    // Skip if it is actually one of the software numbers already captured.
    if ([...map.values()].some((i) => i.value === value)) continue;
    pushUnique(map, {
      kind: "unknown-label",
      value,
      offset: m.index ?? null,
      source: "content-pattern",
      confidence: "low",
      note: "سلسلة تشبه رقم قطعة/هاردوير؛ المعنى غير مثبت",
    });
  }
  // File-name identifiers (software + MCU) — always low confidence, marked as name-only.
  const nm = fileName.toUpperCase();
  for (const m of nm.matchAll(SW_RE)) {
    const value = (m[1] ?? m[2] ?? m[3] ?? "").toUpperCase();
    if (value)
      pushUnique(map, {
        kind: "software",
        value,
        offset: null,
        source: "file-name",
        confidence: "low",
        note: "من اسم الملف فقط — تلميح لا يُعتمد عليه للتوافق",
      });
  }
  for (const m of nm.matchAll(/\bTC(17[0-9]{2})\b/g)) {
    pushUnique(map, {
      kind: "mcu",
      value: `TC${m[1] ?? ""}`,
      offset: null,
      source: "file-name",
      confidence: "low",
      note: "من اسم الملف فقط",
    });
  }

  return [...map.values()].sort(
    (a, b) => (a.offset ?? Number.MAX_SAFE_INTEGER) - (b.offset ?? Number.MAX_SAFE_INTEGER),
  );
}

/** Full identity summary for a file, combining byte analysis and identifier extraction. */
export async function identifyFile(
  fileName: string,
  data: Uint8Array,
  knownEcus: EcuType[],
): Promise<FileIdentitySummary> {
  const a: BinAnalysis = await analyzeBinary(fileName, data, knownEcus);
  const identifiers = a.readable ? extractIdentifiers(fileName, data, knownEcus) : [];
  const contentSoftwareNumbers = [
    ...new Set(
      identifiers
        .filter((i) => i.kind === "software" && i.source !== "file-name")
        .map((i) => i.value),
    ),
  ];
  return {
    fileName,
    sizeBytes: a.sizeBytes,
    sha256: a.sha256,
    readable: a.readable,
    ...(a.error ? { error: a.error } : {}),
    identifiers,
    contentSoftwareNumbers,
    ecuCodes: a.detectedEcuCodes,
    mcus: a.detectedMcus,
  };
}

/** Used by tests/debug: list raw printable strings around an offset. */
export function stringsNear(data: Uint8Array, minLen = 4): string[] {
  return extractAsciiStrings(data, minLen, 50000);
}
