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
  | { kind: "A"; analysis: BinAnalysis; record: SoftwareRecord; ecu: EcuType }
  | { kind: "B"; analysis: BinAnalysis; softwareNumber: string | null; ecuCode: string | null }
  | { kind: "C"; analysis: BinAnalysis; reasons: string[]; record?: SoftwareRecord; ecu?: EcuType };
