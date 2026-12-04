import net from "net";
import { IMalwareScanner, ScanResult } from "./scanner.interface";
import { env } from "../../config/env";

/**
 * ClamAvScanner
 * Production anti-virus inspection engine using standard clamd TCP INSTREAM protocol.
 * Conforms to fail-closed invariant: on any network or timeout error, isClean evaluates to false.
 */
export class ClamAvScanner implements IMalwareScanner {
  private host: string;
  private port: number;
  private timeoutMs: number;

  constructor() {
    this.host = env.CLAMAV_HOST;
    this.port = env.CLAMAV_PORT;
    this.timeoutMs = env.CLAMAV_TIMEOUT_MS;
  }

  async scanBuffer(buffer: Buffer): Promise<ScanResult> {
    const scannedAt = new Date();

    return new Promise((resolve) => {
      const socket = new net.Socket();
      let response = "";
      let isResolved = false;

      const finish = (result: ScanResult) => {
        if (!isResolved) {
          isResolved = true;
          socket.destroy();
          resolve(result);
        }
      };

      socket.setTimeout(this.timeoutMs);

      socket.on("timeout", () => {
        finish({
          status: "ERROR",
          isClean: false,
          error: `SCANNER_TIMEOUT: ClamAV daemon timed out after ${this.timeoutMs}ms`,
          scannedAt,
        });
      });

      socket.on("error", (err) => {
        finish({
          status: "ERROR",
          isClean: false,
          error: `SCANNER_UNAVAILABLE: ${err.message}`,
          scannedAt,
        });
      });

      socket.connect(this.port, this.host, () => {
        // Send zINSTREAM command (null-terminated)
        socket.write("zINSTREAM\0");

        // Send buffer in chunks (up to 64KB per chunk)
        const chunkSize = 64 * 1024;
        for (let i = 0; i < buffer.length; i += chunkSize) {
          const chunk = buffer.subarray(i, i + chunkSize);
          const lengthHeader = Buffer.alloc(4);
          lengthHeader.writeUInt32BE(chunk.length, 0);
          socket.write(lengthHeader);
          socket.write(chunk);
        }

        // Send 0-length terminator
        const terminator = Buffer.alloc(4);
        terminator.writeUInt32BE(0, 0);
        socket.write(terminator);
      });

      socket.on("data", (chunk) => {
        response += chunk.toString("utf-8");
      });

      socket.on("end", () => {
        const cleanResponse = response.trim();
        if (cleanResponse.includes("OK")) {
          finish({
            status: "CLEAN",
            isClean: true,
            scannedAt,
          });
        } else if (cleanResponse.includes("FOUND")) {
          const match = cleanResponse.match(/stream:\s+(.+?)\s+FOUND/);
          const virusName = match ? match[1] : "Unknown-Virus";
          finish({
            status: "INFECTED",
            isClean: false,
            virusName,
            scannedAt,
          });
        } else {
          finish({
            status: "ERROR",
            isClean: false,
            error: `UNKNOWN_RESPONSE: ${cleanResponse}`,
            scannedAt,
          });
        }
      });
    });
  }
}
