/** Common manufacturers offered as suggestions; any non-empty name may be entered from the UI. */
export const KNOWN_MANUFACTURERS = [
  "Bosch",
  "Continental",
  "Delphi",
  "Marelli",
  "Siemens",
  "Denso",
] as const;
export type Manufacturer = string;

export interface EcuType {
  id: string;
  code: string;
  manufacturer: Manufacturer;
  mcu: string;
  expectedSizeBytes: number;
  notes: string;
}

export interface BinFileMeta {
  fileName: string;
  sizeBytes: number;
  sha256: string;
  uploadedAt: string;
  /** true when the binary bytes are held in the storage service (downloadable / processable) */
  hasData: boolean;
}

/* ---------- Identifier extraction (content-based, with provenance) ---------- */

export type IdentifierKind =
  "software" | "ecu-code" | "mcu" | "hardware" | "calibration" | "vag-sw" | "unknown-label";
/** How the value was found. "file-name" is never sufficient for compatibility on its own. */
export type IdentifierSource = "content-string" | "content-pattern" | "file-name";
/** Confidence that the value means what `kind` says. */
export type IdentifierConfidence = "high" | "medium" | "low";

export interface ExtractedIdentifier {
  kind: IdentifierKind;
  value: string;
  /** Byte offset in the file where the value starts; null only for file-name hits. */
  offset: number | null;
  source: IdentifierSource;
  confidence: IdentifierConfidence;
  /** Short human note on why this was classified as it was (no invented meaning). */
  note: string;
}

export interface FileIdentitySummary {
  fileName: string;
  sizeBytes: number;
  sha256: string;
  readable: boolean;
  error?: string;
  identifiers: ExtractedIdentifier[];
  /** Distinct software-number candidates proven from content (not the file name). */
  contentSoftwareNumbers: string[];
  /** Distinct ECU codes matched against the known types. */
  ecuCodes: string[];
  /** MCU signatures found in content. */
  mcus: string[];
}

export interface SoftwareRecord {
  id: string;
  softwareNumber: string;
  ecuTypeId: string;
  /** Vehicle brand (e.g. Volkswagen). Optional: legacy records have none and are grouped under "no brand". */
  brand?: string;
  /**
   * Software numbers extracted from the ORIGINAL file's content when it was saved (never from its name).
   * Matching uses these; legacy records without them fall back to `softwareNumber`.
   * The original's SHA-256 is `original.sha256`.
   */
  contentSoftwareNumbers?: string[];
  original: (BinFileMeta & { immutable: true }) | null;
  modified: (BinFileMeta & { tag: string }) | null;
  notes: string;
  createdAt: string;
  /** Hardware IDs typed by the user (not extracted from content). Shown as user-provided. */
  hardwareIds?: string[];
  /** Calibration IDs typed by the user (not extracted from content). Shown as user-provided. */
  calibrationIds?: string[];
  comparison?: BinaryComparison;
  /** Additional reference/similar/unknown files kept under this software, never auto-merged or treated as compatible. */
  references?: ReferenceFile[];
  /** Seed/demo record: hashes are illustrative only and no real binary exists. */
  sample?: true;
}

/** Explicit, user-assigned status of a stored file. Never inferred from the file name. */
export type FileStatus =
  "original_verified" | "modified_verified" | "reference" | "similar" | "unknown";

export const FILE_STATUS_LABELS: Record<FileStatus, string> = {
  original_verified: "أصلي موثّق",
  modified_verified: "معدّل موثّق",
  reference: "مرجعي",
  similar: "مشابه (غير مثبت)",
  unknown: "غير معروف",
};

/** A reference file attached under a software record, with its own status and blob key suffix. */
export interface ReferenceFile {
  id: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  status: FileStatus;
  /** Where the file came from (tool, bench read, client, …) — free text, user-provided. */
  source: string;
  notes: string;
  addedAt: string;
  hasData: boolean;
  /** 1-based sequence among the files attached under the same software (assigned on add). */
  version?: number;
  identifiers?: ExtractedIdentifier[];
}

export interface BinaryComparison {
  /** v1 = legacy (each changed byte stored as its own region); v2 = contiguous changed runs. */
  version: 1 | 2;
  originalSha256: string;
  modifiedSha256: string;
  sizeBytes: number;
  bytesChanged: number;
  regions: { offset: number; length: number; originalHex: string; modifiedHex: string }[];
  comparedAt: string;
}

/* ---------- Processing profiles (data entered from the UI, no code changes needed) ---------- */

/** Half-open byte range [start, end). */
export interface ByteRange {
  start: number;
  end: number;
}

export interface NamedRange extends ByteRange {
  id: string;
  label: string;
}

/** Generic, publicly documented algorithms only. Whether an ECU uses one is proven per profile by self-test on real reference files. */
export type ChecksumAlgorithm =
  "crc32" | "crc16-ccitt" | "sum8" | "sum16-be" | "sum16-le" | "sum32-be" | "sum32-le";
export type ChecksumComplement = "none" | "ones" | "twos";

export interface ChecksumRule {
  id: string;
  label: string;
  algorithm: ChecksumAlgorithm;
  /** Ranges covered by the checksum, in order. */
  ranges: ByteRange[];
  /** Where the checksum value is stored in the file. */
  storeOffset: number;
  storeEndian: "be" | "le";
  complement: ChecksumComplement;
}

/**
 * A documented location of a hardware or calibration identifier inside the file. Only ever defined by the
 * user from a documented source — the engine never guesses where such an ID lives.
 */
export interface IdentityField {
  id: string;
  kind: "hardware" | "calibration";
  label: string;
  offset: number;
  length: number;
  encoding: "ascii" | "hex";
  /** Where this location is documented (required). */
  source: string;
}

export interface ProcessingProfile {
  id: string;
  name: string;
  ecuTypeId: string;
  /** Explicit software numbers this profile applies to (never "any"). */
  softwareNumbers: string[];
  /** Documented calibration (map) areas. Transferred changes must lie entirely inside these. */
  calibrationRegions: NamedRange[];
  /** Areas that must be byte-identical between the new file and the reference original (e.g. identification block). */
  identityRegions: NamedRange[];
  /** Applied in order; a later rule may cover an earlier rule's stored value. */
  checksumRules: ChecksumRule[];
  /** Documented hardware/calibration ID locations. Without them those compatibility levels stay "unknown". */
  identityFields?: IdentityField[];
  /** Where the definitions come from (map pack / A2L / documentation reference). */
  source: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type CheckStatus = "pass" | "fail" | "info";
export interface TransferCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface OperationAudit {
  stage: "inspection" | "processing";
  inputSha256: string;
  referenceSha256?: string;
  modifiedSha256?: string;
  outputSha256?: string;
  outputSizeBytes?: number;
  bytesChanged?: number;
  regionOffsets?: number[];
  checksumStatus: "unverified" | "verified";
  profileId?: string;
  checks?: TransferCheck[];
  /** "copy" = input identical to reference original, output equals library modified; "transfer" = changes moved onto a different file. */
  mode?: "copy" | "transfer";
}

export type LogResult = "inspected" | "success" | "not_found" | "incompatible" | "unrecognized";

export interface ProcessingLog {
  id: string;
  fileName: string;
  sizeBytes: number;
  softwareNumber: string | null;
  ecuCode: string | null;
  result: LogResult;
  reason: string;
  createdAt: string;
  outputFileName: string | null;
  /** key into storage blob store; only set for genuinely generated outputs */
  outputBlobKey: string | null;
  audit?: OperationAudit;
  /** Seed/demo log entry, not a real operation. */
  sample?: true;
}

export interface BinAnalysis {
  fileName: string;
  sizeBytes: number;
  sha256: string;
  detectedSoftwareNumbers: string[];
  detectedEcuCodes: string[];
  /** software numbers parsed from the file name — a hint only, never sufficient for compatibility */
  fileNameSoftwareNumbers: string[];
  /** microcontroller signatures (e.g. TC1793) found in content or file name */
  detectedMcus: string[];
  fileNameMcus: string[];
  readable: boolean;
  error?: string;
}

/** Real byte comparison between an uploaded file and a library reference original. */
export interface ReferenceDiff {
  referenceSha256: string;
  sameSize: boolean;
  inputSizeBytes: number;
  referenceSizeBytes: number;
  /** Only computed when sizes are equal. */
  bytesDiffering: number | null;
  regionCount: number | null;
  firstOffsets: number[];
}

/**
 * How a file relates to the library, decided from CONTENT only (software number found in the bytes +
 * SHA-256). The file name is never used; it is shown as a hint only.
 */
export type ContentIdentity =
  /** No software number in the file content. */
  | { status: "no-content-sw" }
  /** Software number found in content, but no record carries it. */
  | { status: "not-registered"; softwareNumber: string }
  /** Same software number AND same SHA-256 as a stored reference original. */
  | { status: "reference-match"; softwareNumber: string }
  /** Same software number, but the bytes differ from the stored reference original. */
  | { status: "same-sw-different-file"; softwareNumber: string };

export type MatchOutcome = /** A = byte-identical to the reference original. */
(
  | { kind: "A"; analysis: BinAnalysis; record: SoftwareRecord; ecu: EcuType }
  /** S = same software/ECU/size/signatures but different content: candidate for rule-based transfer, never automatically compatible. */
  | { kind: "S"; analysis: BinAnalysis; record: SoftwareRecord; ecu: EcuType }
  | { kind: "B"; analysis: BinAnalysis; softwareNumber: string | null; ecuCode: string | null }
  | { kind: "C"; analysis: BinAnalysis; reasons: string[]; record?: SoftwareRecord; ecu?: EcuType }
) & { identity: ContentIdentity };

/* ---------- Compatibility engine (separate from comparison) ---------- */

export type CompatVerdict = "compatible" | "conditional" | "rejected" | "unknown";

export const COMPAT_VERDICT_LABELS: Record<CompatVerdict, string> = {
  compatible: "متوافق",
  conditional: "يحتاج تحقق إضافي",
  rejected: "مرفوض",
  unknown: "أدلة غير كافية",
};

/** One independently-evaluated compatibility level. */
export interface CompatLevel {
  id: string;
  label: string;
  /** pass = evidence of match; fail = evidence against / policy violation; unknown = no evidence either way. */
  status: "pass" | "fail" | "unknown";
  detail: string;
  /** When true, a fail here forces overall "rejected" (hard gate), not just "conditional". */
  gating: boolean;
}

export interface CompatResult {
  verdict: CompatVerdict;
  levels: CompatLevel[];
  summary: string;
}

/* ---------- Audit log ---------- */

export type AuditAction =
  | "upload"
  | "analyze"
  | "compare"
  | "compatibility"
  | "reject"
  | "rule-create"
  | "rule-update"
  | "rule-delete"
  | "process-start"
  | "process-reject"
  | "process-success"
  | "download"
  | "compare-save"
  | "compare-delete"
  | "library-update";

export interface AuditEntry {
  id: string;
  action: AuditAction;
  at: string;
  /** Short human summary (Arabic). */
  summary: string;
  /** File names involved, if any. */
  fileNames?: string[];
  /** SHA-256 fingerprints involved (reference integrity). */
  sha256?: string[];
  /** Verdict/result string when relevant. */
  outcome?: string;
}

/** A comparison result kept in the library (summary + capped region list; never the raw files). */
export interface SavedComparison {
  id: string;
  createdAt: string;
  note: string;
  files: {
    name: string;
    sha256: string;
    sizeBytes: number;
    /** "kind:value@offset" strings for content-derived identifiers only. */
    identifiers: string[];
  }[];
  /** Differing-byte counts between each pair of files (-1 when sizes differ). */
  matrix: number[][];
  regionCount: number;
  classified: boolean;
  /** Capped; hex truncated per value. */
  regions: {
    offset: number;
    length: number;
    zoneLabel: string;
    values: string[];
    /** Added later (optional so older saved records stay valid). */
    zone?: "identity" | "calibration" | "unknown";
    differing?: number[];
  }[];
  /** Added later; absent on records saved before restore support. */
  allSameSize?: boolean;
  unionBytes?: number;
  unionPercent?: number;
}
