import { IMalwareScanner } from "./scanner.interface";
import { MockMalwareScanner } from "./mock-scanner.adapter";
import { ClamAvScanner } from "./clamav-scanner.adapter";
import { env } from "../../config/env";

export const mockMalwareScanner = new MockMalwareScanner();

export function createMalwareScanner(): IMalwareScanner {
  if (env.MALWARE_SCANNER_PROVIDER === "clamav") {
    return new ClamAvScanner();
  }
  return mockMalwareScanner;
}

export const malwareScanner = createMalwareScanner();
