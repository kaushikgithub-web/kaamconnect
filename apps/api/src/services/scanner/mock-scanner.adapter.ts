import { IMalwareScanner, ScanResult } from "./scanner.interface";

/**
 * Standard EICAR Antivirus Test File signature string (RFC standard)
 * Safe test pattern recognized by all standard antivirus engines.
 */
export const EICAR_TEST_SIGNATURE = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

/**
 * MockMalwareScanner
 * Deterministic test scanner:
 * - Detects EICAR test string and flags INFECTED
 * - Can be configured to simulate timeouts/network drops to prove fail-closed invariants
 * - Evaluates clean files safely
 */
export class MockMalwareScanner implements IMalwareScanner {
  private simulateFailure = false;
  private simulateTimeout = false;

  setSimulateFailure(fail: boolean): void {
    this.simulateFailure = fail;
  }

  setSimulateTimeout(timeout: boolean): void {
    this.simulateTimeout = timeout;
  }

  async scanBuffer(buffer: Buffer): Promise<ScanResult> {
    const scannedAt = new Date();

    if (this.simulateTimeout) {
      return {
        status: "ERROR",
        isClean: false,
        error: "SCANNER_TIMEOUT: Scan exceeded configured deadline (5000ms)",
        scannedAt,
      };
    }

    if (this.simulateFailure) {
      return {
        status: "ERROR",
        isClean: false,
        error: "SCANNER_UNAVAILABLE: Antivirus daemon socket unreachable (ECONNREFUSED)",
        scannedAt,
      };
    }

    // Check for EICAR standard signature or known malicious patterns
    const content = buffer.toString("utf-8");
    if (content.includes(EICAR_TEST_SIGNATURE) || content.includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE")) {
      return {
        status: "INFECTED",
        isClean: false,
        virusName: "Win.Test.EICAR_HDB-1",
        scannedAt,
      };
    }

    // Clean file
    return {
      status: "CLEAN",
      isClean: true,
      scannedAt,
    };
  }
}
