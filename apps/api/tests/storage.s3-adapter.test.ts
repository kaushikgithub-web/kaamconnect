import { describe, it, expect, vi } from "vitest";
import { S3StorageAdapter, S3HttpHandler } from "../src/services/storage/s3-storage.adapter";
import { AppError } from "../src/types";
import { canonicalizeSha256 } from "../src/utils/file-validator";

describe("S3StorageAdapter Contract & Behavioral Verification", () => {
  const bucket = "test-kyc-bucket";
  const region = "ap-south-1";

    it("1. should omit x-amz-acl header on presigned PUT when ACLs are disabled (Bucket Owner Enforced default)", async () => {
      const adapter = new S3StorageAdapter({
        bucket,
        region,
        endpoint: "https://s3.ap-south-1.amazonaws.com",
        enableAcl: false,
      });

      const res = await adapter.generatePresignedUploadUrl({
        objectKey: "kyc/quarantine/prov-1/PAN_CARD/sample.jpg",
        contentType: "image/jpeg",
        contentLength: 200 * 1024,
        expiresInSeconds: 600,
      });

      expect(res.uploadUrl).toContain("https://s3.ap-south-1.amazonaws.com/test-kyc-bucket/kyc/quarantine/prov-1/PAN_CARD/sample.jpg");
      expect(res.method).toBe("PUT");
      expect(res.headers["Content-Type"]).toBe("image/jpeg");
      expect(res.headers["Content-Length"]).toBe((200 * 1024).toString());
      expect(res.headers["x-amz-server-side-encryption"]).toBe("AES256");
      expect(res.headers["x-amz-acl"]).toBeUndefined(); // ACL omitted for Bucket Owner Enforced buckets
      expect(res.expiresInSeconds).toBe(600);
    });

    it("2. should include x-amz-acl: private only when explicitly configured with enableAcl: true", async () => {
      const adapter = new S3StorageAdapter({
        bucket,
        region,
        endpoint: "https://s3.ap-south-1.amazonaws.com",
        enableAcl: true, // Explicitly enabled for legacy/custom S3 providers requiring ACLs
      });

      const res = await adapter.generatePresignedUploadUrl({
        objectKey: "kyc/quarantine/prov-1/PAN_CARD/sample.jpg",
        contentType: "image/jpeg",
        contentLength: 200 * 1024,
        expiresInSeconds: 600,
      });

      expect(res.headers["x-amz-acl"]).toBe("private");
      expect(res.headers["x-amz-server-side-encryption"]).toBe("AES256");
    });

    it("3. should ensure presigned upload headers match browser upload requirements exactly", async () => {
      const adapter = new S3StorageAdapter({
        bucket,
        region,
        endpoint: "https://s3.ap-south-1.amazonaws.com",
      });

      const res = await adapter.generatePresignedUploadUrl({
        objectKey: "kyc/quarantine/prov-1/PAN_CARD/sample.jpg",
        contentType: "image/jpeg",
        contentLength: 150 * 1024,
      });

      // Strict header consistency for browser PUT
      expect(Object.keys(res.headers).sort()).toEqual([
        "Content-Length",
        "Content-Type",
        "x-amz-server-side-encryption",
      ].sort());
    });

    it("4. should omit x-amz-acl during CopyObject when ACLs are disabled", async () => {
      let capturedHeaders: Record<string, string> = {};
      let copyCalled = false;
      const handler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
        if (init.method === "HEAD") {
          if (url.includes("quarantine")) {
            return new Response(null, {
              status: 200,
              headers: {
                "content-length": "102400",
                "x-amz-checksum-sha256": "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
              },
            });
          }
          if (url.includes("clean")) {
            return copyCalled
              ? new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
                  },
                })
              : new Response(null, { status: 404 });
          }
        }
        if (init.method === "PUT") {
          copyCalled = true;
          capturedHeaders = (init.headers as Record<string, string>) || {};
          return new Response(null, { status: 200 });
        }
        if (init.method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 200 });
      });

      const adapter = new S3StorageAdapter({ bucket, region, httpHandler: handler, enableAcl: false });
      await adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
        expectedSha256: "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
        expectedSizeBytes: 102400,
      });

      expect(capturedHeaders["x-amz-acl"]).toBeUndefined();
      expect(capturedHeaders["x-amz-copy-source"]).toContain("kyc/quarantine/prov-1/doc.png");
      expect(capturedHeaders["x-amz-server-side-encryption"]).toBe("AES256");
    });

    it("5. should include x-amz-acl: private during CopyObject when enableAcl: true", async () => {
      let capturedHeaders: Record<string, string> = {};
      let copyCalled = false;
      const handler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
        if (init.method === "HEAD") {
          if (url.includes("quarantine")) {
            return new Response(null, {
              status: 200,
              headers: {
                "content-length": "102400",
                "x-amz-checksum-sha256": "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
              },
            });
          }
          if (url.includes("clean")) {
            return copyCalled
              ? new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
                  },
                })
              : new Response(null, { status: 404 });
          }
        }
        if (init.method === "PUT") {
          copyCalled = true;
          capturedHeaders = (init.headers as Record<string, string>) || {};
          return new Response(null, { status: 200 });
        }
        if (init.method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        return new Response(null, { status: 200 });
      });

      const adapter = new S3StorageAdapter({ bucket, region, httpHandler: handler, enableAcl: true });
      await adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
        expectedSha256: "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
        expectedSizeBytes: 102400,
      });

      expect(capturedHeaders["x-amz-acl"]).toBe("private");
    });

    it("should never return permanent unauthenticated public object URLs", async () => {
      const adapter = new S3StorageAdapter({
        bucket,
        region,
        endpoint: "https://s3.ap-south-1.amazonaws.com",
      });

      const downloadUrl = await adapter.generatePresignedDownloadUrl(
        "kyc/clean/prov-1/PAN_CARD/sample.jpg",
        600
      );

      // Must be a presigned URL containing authentication query parameters
      expect(downloadUrl).toContain("X-Amz-Expires=");
      expect(downloadUrl).not.toBe("https://s3.ap-south-1.amazonaws.com/test-kyc-bucket/kyc/clean/prov-1/PAN_CARD/sample.jpg");
    });

    it("should enforce the 5MB upload size ceiling before presigning", async () => {
      const adapter = new S3StorageAdapter({
        bucket,
        region,
        endpoint: "https://s3.ap-south-1.amazonaws.com",
      });

      await expect(
        adapter.generatePresignedUploadUrl({
          objectKey: "kyc/quarantine/prov-1/PAN_CARD/sample.jpg",
          contentType: "image/jpeg",
          contentLength: 6 * 1024 * 1024, // 6 MB
        })
      ).rejects.toThrowError(AppError);

      try {
        await adapter.generatePresignedUploadUrl({
          objectKey: "kyc/quarantine/prov-1/PAN_CARD/sample.jpg",
          contentType: "image/jpeg",
          contentLength: 6 * 1024 * 1024,
        });
      } catch (err: unknown) {
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(400);
        expect(appErr.code).toBe("FILE_TOO_LARGE");
      }
    });

    it("should cap presigned upload and download TTL to a maximum of 15 minutes (900 seconds)", async () => {
      const adapter = new S3StorageAdapter({
        bucket,
        region,
        endpoint: "https://s3.ap-south-1.amazonaws.com",
      });

      const upload = await adapter.generatePresignedUploadUrl({
        objectKey: "kyc/quarantine/prov-1/PAN_CARD/sample.jpg",
        contentType: "image/jpeg",
        contentLength: 50 * 1024,
        expiresInSeconds: 3600, // Attempted 1 hour
      });
      expect(upload.expiresInSeconds).toBe(900); // Clamped to 900

      const downloadUrl = await adapter.generatePresignedDownloadUrl(
        "kyc/clean/prov-1/PAN_CARD/sample.jpg",
        3600
      );
      expect(downloadUrl).toContain("X-Amz-Expires=900");
    });

    it("should retrieve object metadata via HEAD request and parse headers correctly", async () => {
      const mockHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
        expect(init.method).toBe("HEAD");
        expect(url).toContain("kyc/quarantine/prov-1/doc.png");
        return new Response(null, {
          status: 200,
          headers: {
            "content-length": "1048576",
            "content-type": "image/png",
            etag: '"d41d8cd98f00b204e9800998ecf8427e"',
            "last-modified": "Wed, 20 Nov 2026 12:00:00 GMT",
          },
        });
      });

      const adapter = new S3StorageAdapter({ bucket, region, httpHandler: mockHandler });
      const metadata = await adapter.getObjectMetadata("kyc/quarantine/prov-1/doc.png");

      expect(metadata).not.toBeNull();
      expect(metadata!.contentLength).toBe(1048576);
      expect(metadata!.contentType).toBe("image/png");
      expect(metadata!.etag).toBe("d41d8cd98f00b204e9800998ecf8427e");
      expect(metadata!.lastModified).toBeInstanceOf(Date);
    });

    it("should return null when object does not exist (HTTP 404)", async () => {
      const mockHandler: S3HttpHandler = vi.fn().mockResolvedValue(
        new Response("Not Found", { status: 404, statusText: "Not Found" })
      );

      const adapter = new S3StorageAdapter({ bucket, region, httpHandler: mockHandler });
      const metadata = await adapter.getObjectMetadata("missing-object.jpg");
      expect(metadata).toBeNull();
    });

    it("should support byte-range GET queries for magic-byte verification (0..15)", async () => {
      const mockHandler: S3HttpHandler = vi.fn().mockImplementation(async (_url, init) => {
        expect(init.method).toBe("GET");
        expect(init.headers["Range"]).toBe("bytes=0-15");

        const headerBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        return new Response(headerBuf, {
          status: 206,
          headers: { "content-range": "bytes 0-15/1048576" },
        });
      });

      const adapter = new S3StorageAdapter({ bucket, region, httpHandler: mockHandler });
      const buffer = await adapter.getObjectBuffer("kyc/quarantine/prov-1/doc.png", { start: 0, end: 15 });

      expect(buffer).not.toBeNull();
      expect(buffer![0]).toBe(0x89);
      expect(buffer![1]).toBe(0x50);
    });

      it("should preserve quarantine source on S3 copy failure in retry-safe move workflow", async () => {
        let copyCalled = false;
        let deleteCalled = false;

        // Simulate S3 copy failure (HTTP 500)
        const failingHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
          if (init.method === "HEAD") {
            if (url.includes("quarantine")) {
              return new Response(null, { status: 200, headers: { "content-length": "102400" } });
            }
            return new Response(null, { status: 404 });
          }
          if (init.method === "PUT") {
            copyCalled = true;
            return new Response("Internal S3 Copy Error", { status: 500, statusText: "Internal Error" });
          }
          if (init.method === "DELETE") {
            deleteCalled = true;
            return new Response(null, { status: 204 });
          }
          return new Response(null, { status: 200 });
        });

        const adapter = new S3StorageAdapter({ bucket, region, httpHandler: failingHandler });

        await expect(
          adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png")
        ).rejects.toThrowError(/S3 CopyObject failed with HTTP status 500/);

        expect(copyCalled).toBe(true);
        expect(deleteCalled).toBe(false); // Source PRESERVED in quarantine!
      });

      it("should preserve quarantine source if destination metadata verification fails after copy", async () => {
        let copyCalled = false;
        let deleteCalled = false;

        const corruptDestHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
          if (init.method === "HEAD") {
            if (url.includes("quarantine")) {
              return new Response(null, { status: 200, headers: { "content-length": "102400" } });
            }
            if (url.includes("clean")) {
              // Pre-copy returns 404, post-copy returns mismatched corrupted size!
              return copyCalled
                ? new Response(null, { status: 200, headers: { "content-length": "50000" } })
                : new Response(null, { status: 404 });
            }
          }
          if (init.method === "PUT") {
            copyCalled = true;
            return new Response(null, { status: 200 });
          }
          if (init.method === "DELETE") {
            deleteCalled = true;
            return new Response(null, { status: 204 });
          }
          return new Response(null, { status: 200 });
        });

        const adapter = new S3StorageAdapter({ bucket, region, httpHandler: corruptDestHandler });

        await expect(
          adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png")
        ).rejects.toThrowError(/Destination object size mismatch after copy/);

        expect(deleteCalled).toBe(false); // Source was PRESERVED in quarantine!
      });

        it("should handle idempotent move when destination already exists with matching size", async () => {
          let copyCalled = false;
          let deleteCalled = false;

            const retryHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
              if (init.method === "HEAD") {
                // Both source and destination exist with identical length from a prior attempt
                return new Response(null, { status: 200, headers: { "content-length": "102400" } });
              }
              if (init.method === "PUT") {
                copyCalled = true;
                return new Response(null, { status: 200 });
              }
              if (init.method === "DELETE") {
                deleteCalled = true;
                return new Response(null, { status: 204 });
              }
              return new Response(null, { status: 200 });
            });

            const adapter = new S3StorageAdapter({ bucket, region, httpHandler: retryHandler });
            await adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png");

            expect(copyCalled).toBe(false); // Copy was skipped because destination already valid!
            expect(deleteCalled).toBe(true);  // Quarantine source cleaned up safely
          });

        it("should safely complete and log warning if copy succeeds but source deletion fails", async () => {
          const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
          let copyCalled = false;
          let deleteAttempted = false;

          const deleteFailHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, { status: 200, headers: { "content-length": "102400" } });
              }
              // First HEAD for clean returns 404, post-copy HEAD returns 200
              if (url.includes("clean")) {
                return copyCalled
                  ? new Response(null, { status: 200, headers: { "content-length": "102400" } })
                  : new Response(null, { status: 404 });
              }
            }
            if (init.method === "PUT") {
              copyCalled = true;
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              deleteAttempted = true;
              return new Response("Internal Error", { status: 500, statusText: "S3 Delete Timeout" });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: deleteFailHandler });
          // Should NOT throw fatal error, because destination was successfully created and verified
          await adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png");

          expect(copyCalled).toBe(true);
          expect(deleteAttempted).toBe(true);
          expect(warnSpy).toHaveBeenCalledWith(
            expect.stringContaining("[StorageReconciliationWarning]")
          );
          warnSpy.mockRestore();
        });

        it("should complete idempotently without errors when destination exists and source is already deleted", async () => {
          const priorCompletionHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, { status: 404 }); // Source already gone
              }
              if (url.includes("clean")) {
                return new Response(null, { status: 200, headers: { "content-length": "102400" } });
              }
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: priorCompletionHandler });
          // Should resolve cleanly
          await expect(
            adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png")
          ).resolves.toBeUndefined();
        });

        it("should fail closed on retry if existing destination has mismatched size", async () => {
          let copyCalled = false;
          let deleteCalled = false;

          const corruptRetryHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, { status: 200, headers: { "content-length": "102400" } });
              }
              if (url.includes("clean")) {
                // Existing destination from prior run has mismatched size 20000
                return new Response(null, { status: 200, headers: { "content-length": "20000" } });
              }
            }
            if (init.method === "PUT") {
              copyCalled = true;
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              deleteCalled = true;
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: corruptRetryHandler });
          await expect(
            adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
              expectedSizeBytes: 102400,
            })
          ).rejects.toThrowError(/Existing destination object size mismatch/);

          expect(copyCalled).toBe(false); // Copy not attempted on corrupt retry
          expect(deleteCalled).toBe(false); // Quarantine source preserved
        });

        // =========================================================================
        // Requirement 1: SHA-256 Integrity Verification Failure-Injection Tests
        // =========================================================================
        it("SHA-256 Test 1 & 5: should fail closed and preserve source when destination has correct size but wrong SHA-256", async () => {
          let copyCalled = false;
          let deleteCalled = false;
          const expectedSha256 = "1111111111111111111111111111111111111111111111111111111111111111";
          const wrongSha256 = "2222222222222222222222222222222222222222222222222222222222222222";

          const wrongChecksumHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": expectedSha256,
                  },
                });
              }
              if (url.includes("clean")) {
                // Pre-copy 404, post-copy returns correct size but WRONG SHA-256
                return copyCalled
                  ? new Response(null, {
                      status: 200,
                      headers: {
                        "content-length": "102400",
                        "x-amz-checksum-sha256": wrongSha256,
                      },
                    })
                  : new Response(null, { status: 404 });
              }
            }
            if (init.method === "PUT") {
              copyCalled = true;
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              deleteCalled = true;
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: wrongChecksumHandler });

          await expect(
            adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
              expectedSha256,
              expectedSizeBytes: 102400,
            })
          ).rejects.toThrowError(/checksum mismatch after copy/);

          // Invariant 5: Source deletion was NOT called! Source remains intact in quarantine!
          expect(deleteCalled).toBe(false);
        });

        it("SHA-256 Test 2 & 5: should fail closed and preserve source when destination checksum is missing", async () => {
          let copyCalled = false;
          let deleteCalled = false;
          const expectedSha256 = "1111111111111111111111111111111111111111111111111111111111111111";

          const missingChecksumHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": expectedSha256,
                  },
                });
              }
              if (url.includes("clean")) {
                // Pre-copy 404, post-copy returns correct size but missing checksum header
                return copyCalled
                  ? new Response(null, {
                      status: 200,
                      headers: {
                        "content-length": "102400",
                      },
                    })
                  : new Response(null, { status: 404 });
              }
            }
            if (init.method === "PUT") {
              copyCalled = true;
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              deleteCalled = true;
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: missingChecksumHandler });

          await expect(
            adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
              expectedSha256,
              expectedSizeBytes: 102400,
            })
          ).rejects.toThrowError(/missing.*SHA-256 checksum.*after copy/i);

          // Invariant 5: Source deletion was NOT called!
          expect(deleteCalled).toBe(false);
        });

        it("SHA-256 Test 3: should fail closed when existing destination during retry has a mismatched checksum", async () => {
          let deleteCalled = false;
          let copyCalled = false;
          const expectedSha256 = "1111111111111111111111111111111111111111111111111111111111111111";
          const corruptSha256 = "3333333333333333333333333333333333333333333333333333333333333333";

          const retryCorruptChecksumHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": expectedSha256,
                  },
                });
              }
              if (url.includes("clean")) {
                // Existing destination from prior run has matching size but MISMATCHED checksum
                return new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": corruptSha256,
                  },
                });
              }
            }
            if (init.method === "PUT") {
              copyCalled = true;
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              deleteCalled = true;
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: retryCorruptChecksumHandler });

          await expect(
            adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
              expectedSha256,
              expectedSizeBytes: 102400,
            })
          ).rejects.toThrowError(/Existing destination object checksum mismatch/);

          // Neither copy nor source deletion allowed on invalid existing destination!
          expect(copyCalled).toBe(false);
          expect(deleteCalled).toBe(false);
        });

        it("SHA-256 Test 4: should verify destination checksum matches and succeed on retry", async () => {
          let copyCalled = false;
          let deleteCalled = false;
          const expectedSha256 = "1111111111111111111111111111111111111111111111111111111111111111";

          const validRetryHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              return new Response(null, {
                status: 200,
                headers: {
                  "content-length": "102400",
                  "x-amz-checksum-sha256": expectedSha256, // Both quarantine and clean match!
                },
              });
            }
            if (init.method === "PUT") {
              copyCalled = true;
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              deleteCalled = true;
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: validRetryHandler });

          await adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
            expectedSha256,
            expectedSizeBytes: 102400,
          });

          expect(copyCalled).toBe(false); // Copy skipped because existing destination matches SHA-256!
          expect(deleteCalled).toBe(true);  // Quarantine source cleaned up safely
        });

        // =========================================================================
        // Batch 2C-C S3 Checksum Protocol Verification Tests
        // =========================================================================

        it("Protocol Test 1: canonicalizeSha256 should canonicalize hex and AWS Base64, and reject multipart composite checksums", () => {
          const hex = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
          const upperHex = "E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855";
          const base64 = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=";

          // 1. Lowercase and uppercase hex normalize to lowercase hex
          expect(canonicalizeSha256(hex)).toBe(hex);
          expect(canonicalizeSha256(upperHex)).toBe(hex);

          // 2. AWS S3 Base64 decodes and converts to canonical lowercase hex
          expect(canonicalizeSha256(base64)).toBe(hex);

          // 3. Rejects incompatible multipart composite checksums (hyphen suffix)
          expect(canonicalizeSha256("47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=-1")).toBeNull();
          expect(canonicalizeSha256("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855-2")).toBeNull();

          // 4. Rejects null, empty or invalid strings
          expect(canonicalizeSha256(null)).toBeNull();
          expect(canonicalizeSha256("")).toBeNull();
          expect(canonicalizeSha256("invalid-hash")).toBeNull();
          expect(canonicalizeSha256("47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU")).toBeNull(); // Missing padding
        });

        it("Protocol Test 2: should convert AWS S3 Base64 SHA-256 responses to canonical hex and verify match", async () => {
          let copyCalled = false;
          let deleteCalled = false;
          // SHA-256 for empty string
          const expectedHex = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
          // Standard AWS S3 Base64 header value for the same 32-byte hash
          const awsBase64 = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=";

          const base64Handler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": awsBase64,
                  },
                });
              }
              if (url.includes("clean")) {
                return copyCalled
                  ? new Response(null, {
                      status: 200,
                      headers: {
                        "content-length": "102400",
                        "x-amz-checksum-sha256": awsBase64, // AWS returns Base64
                      },
                    })
                  : new Response(null, { status: 404 });
              }
            }
            if (init.method === "PUT") {
              copyCalled = true;
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              deleteCalled = true;
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: base64Handler });
          await adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
            expectedSha256: expectedHex,
            expectedSizeBytes: 102400,
          });

          expect(copyCalled).toBe(true);
          expect(deleteCalled).toBe(true); // Verified through Base64-to-hex canonicalization and deleted safely
        });

        it("Protocol Test 3: should fail closed when user metadata matches but actual server-computed checksum is missing", async () => {
          let copyCalled = false;
          let deleteCalled = false;
          const expectedSha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

          const metaOnlyHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
                  },
                });
              }
              if (url.includes("clean")) {
                // Post-copy returns matching user metadata, but MISSING x-amz-checksum-sha256
                return copyCalled
                  ? new Response(null, {
                      status: 200,
                      headers: {
                        "content-length": "102400",
                        "x-amz-meta-checksum-sha256": expectedSha256, // User metadata claim matches!
                        // No x-amz-checksum-sha256!
                      },
                    })
                  : new Response(null, { status: 404 });
              }
            }
            if (init.method === "PUT") {
              copyCalled = true;
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              deleteCalled = true;
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: metaOnlyHandler });

          await expect(
            adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
              expectedSha256,
              expectedSizeBytes: 102400,
            })
          ).rejects.toThrowError(/missing server-computed SHA-256 checksum/i);

          // User metadata is NOT trusted as proof of integrity! Quarantine source preserved!
          expect(deleteCalled).toBe(false);
        });

        it("Protocol Test 4: should fail closed when user metadata matches but actual server-computed checksum differs", async () => {
          let copyCalled = false;
          let deleteCalled = false;
          const expectedSha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
          const wrongBase64 = "1111111111111111111111111111111111111111111=";

          const metaMatchesActualDiffersHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
                  },
                });
              }
              if (url.includes("clean")) {
                return copyCalled
                  ? new Response(null, {
                      status: 200,
                      headers: {
                        "content-length": "102400",
                        "x-amz-meta-checksum-sha256": expectedSha256, // User metadata claim matches
                        "x-amz-checksum-sha256": wrongBase64, // Actual S3 checksum DOES NOT MATCH
                      },
                    })
                  : new Response(null, { status: 404 });
              }
            }
            if (init.method === "PUT") {
              copyCalled = true;
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              deleteCalled = true;
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: metaMatchesActualDiffersHandler });

          await expect(
            adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
              expectedSha256,
              expectedSizeBytes: 102400,
            })
          ).rejects.toThrowError(/checksum mismatch after copy/i);

          expect(deleteCalled).toBe(false); // Source preserved!
        });

        it("Protocol Test 5: should send x-amz-checksum-mode: ENABLED during HeadObject metadata retrieval", async () => {
          let capturedHeadHeaders: Record<string, string> = {};

          const headHandler: S3HttpHandler = vi.fn().mockImplementation(async (_url, init) => {
            if (init.method === "HEAD") {
              capturedHeadHeaders = (init.headers as Record<string, string>) || {};
              return new Response(null, {
                status: 200,
                headers: {
                  "content-length": "102400",
                  "content-type": "image/jpeg",
                  "x-amz-checksum-sha256": "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
                },
              });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: headHandler });
          const metadata = await adapter.getObjectMetadata("kyc/quarantine/prov-1/doc.jpg");

          expect(capturedHeadHeaders["x-amz-checksum-mode"]).toBe("ENABLED");
          expect(metadata?.checksumSha256).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        });

        it("Protocol Test 6: should send x-amz-checksum-algorithm: SHA256 and omit x-amz-checksum-sha256 during CopyObject", async () => {
          let capturedCopyHeaders: Record<string, string> = {};
          let copyCalled = false;
          const expectedSha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
          const awsBase64 = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=";

          const copyHeadersHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": awsBase64,
                  },
                });
              }
              if (url.includes("clean")) {
                return copyCalled
                  ? new Response(null, {
                      status: 200,
                      headers: {
                        "content-length": "102400",
                        "x-amz-checksum-sha256": awsBase64,
                      },
                    })
                  : new Response(null, { status: 404 });
              }
            }
            if (init.method === "PUT") {
              copyCalled = true;
              capturedCopyHeaders = (init.headers as Record<string, string>) || {};
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: copyHeadersHandler });
          await adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
            expectedSha256,
            expectedSizeBytes: 102400,
          });

          // Documented AWS S3 CopyObject checksum protocol
          expect(capturedCopyHeaders["x-amz-checksum-algorithm"]).toBe("SHA256");
          expect(capturedCopyHeaders["x-amz-metadata-directive"]).toBe("REPLACE");
          expect(capturedCopyHeaders["x-amz-meta-checksum-sha256"]).toBe(expectedSha256);
          // Crucial: Must NOT send x-amz-checksum-sha256 on CopyObject
          expect(capturedCopyHeaders["x-amz-checksum-sha256"]).toBeUndefined();
        });

        it("Protocol Test 7: should fail closed and preserve source when CopyObject returns HTTP 200 with embedded XML Error", async () => {
          let copyCalled = false;
          let deleteCalled = false;
          const expectedSha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

          const embeddedErrorHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, {
                  status: 200,
                  headers: { "content-length": "102400" },
                });
              }
              return new Response(null, { status: 404 });
            }
            if (init.method === "PUT") {
              copyCalled = true;
              // AWS S3 standard behavior: Returns HTTP 200 with XML Error body on mid-stream copy failures
              const xmlError = `<?xml version="1.0" encoding="UTF-8"?>
<Error>
    <Code>InternalError</Code>
    <Message>We encountered an internal error. Please try again.</Message>
    <Resource>/test-kyc-bucket/kyc/clean/prov-1/doc.png</Resource>
    <RequestId>4442587FB7D0A2F9</RequestId>
</Error>`;
              return new Response(xmlError, {
                status: 200,
                headers: { "Content-Type": "application/xml" },
              });
            }
            if (init.method === "DELETE") {
              deleteCalled = true;
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: embeddedErrorHandler });

          await expect(
            adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
              expectedSha256,
              expectedSizeBytes: 102400,
            })
          ).rejects.toThrowError(/S3 CopyObject failed with embedded error \[InternalError\]/);

          expect(copyCalled).toBe(true);
          // Invariant: Quarantine source is NOT deleted!
          expect(deleteCalled).toBe(false);
        });

        it("Protocol Test 8: should reject incompatible multipart composite checksums and preserve source in quarantine", async () => {
          let copyCalled = false;
          let deleteCalled = false;
          const expectedSha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
          const multipartChecksum = "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=-2"; // S3 multipart composite format

          const multipartHandler: S3HttpHandler = vi.fn().mockImplementation(async (url, init) => {
            if (init.method === "HEAD") {
              if (url.includes("quarantine")) {
                return new Response(null, {
                  status: 200,
                  headers: {
                    "content-length": "102400",
                    "x-amz-checksum-sha256": "47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
                  },
                });
              }
              if (url.includes("clean")) {
                return copyCalled
                  ? new Response(null, {
                      status: 200,
                      headers: {
                        "content-length": "102400",
                        "x-amz-checksum-sha256": multipartChecksum, // Multipart composite checksum returned
                      },
                    })
                  : new Response(null, { status: 404 });
              }
            }
            if (init.method === "PUT") {
              copyCalled = true;
              return new Response(null, { status: 200 });
            }
            if (init.method === "DELETE") {
              deleteCalled = true;
              return new Response(null, { status: 204 });
            }
            return new Response(null, { status: 200 });
          });

          const adapter = new S3StorageAdapter({ bucket, region, httpHandler: multipartHandler });

          await expect(
            adapter.moveObject("kyc/quarantine/prov-1/doc.png", "kyc/clean/prov-1/doc.png", {
              expectedSha256,
              expectedSizeBytes: 102400,
            })
          ).rejects.toThrowError(/missing server-computed SHA-256 checksum/i);

          expect(deleteCalled).toBe(false); // Source preserved in quarantine!
        });
      });
