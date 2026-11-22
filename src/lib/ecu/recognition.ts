/**
 * Recognition (which library record a file belongs to) is separate from processing (whether a modification
 * can be applied). A file is recognised as soon as the software number found in its CONTENT matches a
 * record — regardless of SHA-256, processing profiles or check results.
 */
import type { EcuType, MatchOutcome, SoftwareRecord } from "@/services/ecuTypes";
import type { TransferDecision } from "@/services/ecuProcessingEngine";
import { normalizeBrand } from "./libraryGroups";

export interface Recognition {
  /** Software number found in the file content. */
  softwareNumber: string;
  record: SoftwareRecord;
  /** ECU code of the record's ECU type; null if that type no longer exists. */
  ecuCode: string | null;
  /** Normalised brand, or "" when the record has none. */
  brand: string;
  /** Informational only — never affects recognition. */
  sameBytesAsReference: boolean;
}

export function recognizeFile(out: MatchOutcome, ecuTypes: EcuType[]): Recognition | null {
  const id = out.identity;
  if (id.status !== "reference-match" && id.status !== "same-sw-different-file") return null;
  const record = out.kind === "B" ? undefined : out.record;
  if (!record) return null;
  return {
    softwareNumber: id.softwareNumber,
    record,
    ecuCode: ecuTypes.find((e) => e.id === record.ecuTypeId)?.code ?? null,
    brand: normalizeBrand(record.brand),
    sameBytesAsReference: id.status === "reference-match",
  };
}

/** Processing status, independent from recognition. Never labels the file itself as rejected. */
export function processingStatus(
  out: MatchOutcome,
  decision: TransferDecision | null,
): { ready: boolean; title: string } {
  const ready = (out.kind === "A" || out.kind === "S") && !!decision?.allowed;
  return ready
    ? { ready, title: "حالة المعالجة: جاهزة — يمكن توليد الملف وفق قواعد موثّقة" }
    : { ready, title: "حالة المعالجة: غير متاحة حالياً" };
}
