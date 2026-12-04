/**
 * KaamConnect — Malware Scanner Interface
 * Defines contracts for anti-virus and binary inspection engines (ClamAV, VirusTotal, Mock).
 */

export type ScanStatus = "CLEAN" | "INFECTED" | "ERROR";

export interface ScanResult {
  status: ScanStatus;
  isClean: boolean;
  virusName?: string;
  error?: string;
  scannedAt: Date;
}

export interface IMalwareScanner {
  /**
   * Scans a binary buffer for known viruses, trojans, and malicious payloads.
   * Invariant: Must fail closed (isClean: false) on timeouts, crashes, or connection failures.
   */
  scanBuffer(buffer: Buffer): Promise<ScanResult>;
}
