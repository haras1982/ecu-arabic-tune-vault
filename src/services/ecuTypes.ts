/** Common manufacturers offered as suggestions; any non-empty name may be entered from the UI. */
export const KNOWN_MANUFACTURERS = ["Bosch", "Continental", "Delphi", "Marelli", "Siemens", "Denso"] as const;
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

export interface SoftwareRecord {
  id: string;
  softwareNumber: string;
  ecuTypeId: string;
  original: (BinFileMeta & { immutable: true }) | null;
  modified: (BinFileMeta & { tag: string }) | null;
  notes: string;
  createdAt: string;
  comparison?: BinaryComparison;
  /** Seed/demo record: hashes are illustrative only and no real binary exists. */
  sample?: true;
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
export interface ByteRange { start: number; end: number }

export interface NamedRange extends ByteRange { id: string; label: string }

/** Generic, publicly documented algorithms only. Whether an ECU uses one is proven per profile by self-test on real reference files. */
export type ChecksumAlgorithm = "crc32" | "crc16-ccitt" | "sum8" | "sum16-be" | "sum16-le" | "sum32-be" | "sum32-le";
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
  /** Where the definitions come from (map pack / A2L / documentation reference). */
  source: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type CheckStatus = "pass" | "fail" | "info";
export interface TransferCheck { id: string; label: string; status: CheckStatus; detail: string }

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

export type MatchOutcome =
  /** A = byte-identical to the reference original. */
  | { kind: "A"; analysis: BinAnalysis; record: SoftwareRecord; ecu: EcuType }
  /** S = same software/ECU/size/signatures but different content: candidate for rule-based transfer, never automatically compatible. */
  | { kind: "S"; analysis: BinAnalysis; record: SoftwareRecord; ecu: EcuType }
  | { kind: "B"; analysis: BinAnalysis; softwareNumber: string | null; ecuCode: string | null }
  | { kind: "C"; analysis: BinAnalysis; reasons: string[]; record?: SoftwareRecord; ecu?: EcuType };
