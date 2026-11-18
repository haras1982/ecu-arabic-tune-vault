export type Manufacturer = "Bosch" | "Continental" | "Delphi" | "Marelli" | "Siemens" | "Denso";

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
}

export interface BinaryComparison {
  version: 1;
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

export type MatchOutcome =
  | { kind: "A"; analysis: BinAnalysis; record: SoftwareRecord; ecu: EcuType }
  | { kind: "B"; analysis: BinAnalysis; softwareNumber: string | null; ecuCode: string | null }
  | { kind: "C"; analysis: BinAnalysis; reasons: string[]; record?: SoftwareRecord; ecu?: EcuType };
