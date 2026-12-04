import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import {
  PrismaClient,
  UserRole,
  UserStatus,
  DocumentType,
  DocumentIngestionStatus,
  VerificationStatus,
  BookingStatus,
  PricingType,
  AssignmentStatus,
} from "@prisma/client";
import { createApp } from "../src/app";
import { storageService } from "../src/services/storage/storage.service";
import { EICAR_TEST_SIGNATURE } from "../src/services/scanner/mock-scanner.adapter";
import { mockMalwareScanner } from "../src/services/scanner/scanner.service";
import { generateAccessToken } from "../src/utils/jwt";
import { hashPassword } from "../src/utils/crypto";

const app = createApp();
const prisma = new PrismaClient();

function createValidJpegBuffer(size = 50 * 1024): Buffer {
  const buf = Buffer.alloc(size, 0xaa);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return buf;
}

function createValidPngBuffer(size = 50 * 1024): Buffer {
  const buf = Buffer.alloc(size, 0xbb);
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  header.forEach((b, i) => {
    buf[i] = b;
  });
  return buf;
}

function createValidPdfBuffer(size = 50 * 1024): Buffer {
  const buf = Buffer.alloc(size, 0xcc);
  buf.write("%PDF-1.4\n", 0);
  return buf;
}

function createEicarBuffer(size = 50 * 1024): Buffer {
  const buf = Buffer.alloc(size, 0xdd);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf.write(EICAR_TEST_SIGNATURE, 10);
  return buf;
}

function createCorruptedSignatureBuffer(size = 50 * 1024): Buffer {
  const buf = Buffer.alloc(size, 0xee);
  buf.write("NOT_A_VALID_HEADER", 0);
  return buf;
}

describe("Batch 2C-C: Provider KYC Document Upload, Private Storage & Malware Scanning", () => {
  const kycProviderPhone1 = "9988002201";
  const kycProviderPhone2 = "9988002202";
  const kycCustomerPhone = "9988002203";

  const allTestPhones = [kycProviderPhone1, kycProviderPhone2, kycCustomerPhone];

  let provider1Id = "";
  let provider2Id = "";
  let provider1Token = "";
  let provider2Token = "";
  let customerToken = "";

  beforeAll(async () => {
    // 1. Clean up any existing test records
    await prisma.providerDocument.deleteMany({
      where: { provider: { user: { phone: { in: allTestPhones } } } },
    });
    await prisma.providerService.deleteMany({
      where: { provider: { user: { phone: { in: allTestPhones } } } },
    });
    await prisma.providerServiceArea.deleteMany({
      where: { provider: { user: { phone: { in: allTestPhones } } } },
    });
    await prisma.providerProfile.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await prisma.customerProfile.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await prisma.user.deleteMany({ where: { phone: { in: allTestPhones } } });

    // 2. Create Provider 1
    const user1 = await prisma.user.create({
      data: {
        phone: kycProviderPhone1,
        role: UserRole.PROVIDER,
        status: UserStatus.ACTIVE,
        passwordHash: await hashPassword("TestPass123!"),
        providerProfile: {
          create: {
            fullName: "KYC Provider One",
            tradeCategory: "PLUMBING",
            tradeCategoryHi: "प्लम्बर",
            verificationStatus: VerificationStatus.PENDING,
          },
        },
      },
      include: { providerProfile: true },
    });
    provider1Id = user1.providerProfile!.id;
    provider1Token = generateAccessToken({
      sub: user1.id,
      role: UserRole.PROVIDER,
      status: UserStatus.ACTIVE,
      sessionId: "sess-kyc-1",
      tokenVersion: 1,
    });

    // 3. Create Provider 2 (for IDOR tests)
    const user2 = await prisma.user.create({
      data: {
        phone: kycProviderPhone2,
        role: UserRole.PROVIDER,
        status: UserStatus.ACTIVE,
        passwordHash: await hashPassword("TestPass123!"),
        providerProfile: {
          create: {
            fullName: "KYC Provider Two",
            tradeCategory: "ELECTRICAL",
            tradeCategoryHi: "इलेक्ट्रीशियन",
            verificationStatus: VerificationStatus.PENDING,
          },
        },
      },
      include: { providerProfile: true },
    });
    provider2Id = user2.providerProfile!.id;
    expect(provider2Id).toBeDefined();
    provider2Token = generateAccessToken({
      sub: user2.id,
      role: UserRole.PROVIDER,
      status: UserStatus.ACTIVE,
      sessionId: "sess-kyc-2",
      tokenVersion: 1,
    });

    // 4. Create Pure Customer (without provider profile)
    const custUser = await prisma.user.create({
      data: {
        phone: kycCustomerPhone,
        role: UserRole.CUSTOMER,
        status: UserStatus.ACTIVE,
        passwordHash: await hashPassword("TestPass123!"),
        customerProfile: {
          create: {
            fullName: "Pure Customer Account",
          },
        },
      },
    });
    customerToken = generateAccessToken({
      sub: custUser.id,
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      sessionId: "sess-kyc-cust",
      tokenVersion: 1,
    });
  }, 60000);

  beforeEach(() => {
    // Reset scanner flags to clean baseline before each test
    mockMalwareScanner.setSimulateFailure(false);
    mockMalwareScanner.setSimulateTimeout(false);
  });

  afterAll(async () => {
    await prisma.providerDocument.deleteMany({
      where: { provider: { user: { phone: { in: allTestPhones } } } },
    });
    await prisma.providerService.deleteMany({
      where: { provider: { user: { phone: { in: allTestPhones } } } },
    });
    await prisma.providerServiceArea.deleteMany({
      where: { provider: { user: { phone: { in: allTestPhones } } } },
    });
    await prisma.providerProfile.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await prisma.customerProfile.deleteMany({
      where: { user: { phone: { in: allTestPhones } } },
    });
    await prisma.user.deleteMany({ where: { phone: { in: allTestPhones } } });
    await prisma.$disconnect();
  }, 60000);

  // =========================================================================
  // Test 1: Valid document upload authorization
  // =========================================================================
  it("Test 1: should authorize a valid document upload intent and return presigned upload URL", async () => {
    const res = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "PAN_CARD",
        fileSizeBytes: 100 * 1024, // 100 KB
        mimeType: "image/jpeg",
        documentNumberMasked: "ABCDE1234F",
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.documentId).toBeDefined();
    expect(res.body.data.uploadUrl).toBeDefined();
    expect(res.body.data.method).toBe("PUT");
    expect(res.body.data.headers["Content-Length"]).toBe((100 * 1024).toString());
    expect(res.body.data.headers["Content-Type"]).toBe("image/jpeg");
    expect(res.body.data.objectKey).toContain("kyc/quarantine/");
    expect(res.body.data.expiresInSeconds).toBe(900);

    // Verify DB record initialized in UPLOAD_PENDING
    const dbDoc = await prisma.providerDocument.findUnique({
      where: { id: res.body.data.documentId },
    });
    expect(dbDoc).toBeDefined();
    expect(dbDoc?.ingestionStatus).toBe(DocumentIngestionStatus.UPLOAD_PENDING);
    expect(dbDoc?.verificationStatus).toBe(VerificationStatus.PENDING);
    expect(dbDoc?.documentNumberMasked).toBe("ABCDE1234F");
  });

  // =========================================================================
  // Test 2: Unauthorized customer attempting provider KYC upload
  // =========================================================================
  it("Test 2: should reject unauthorized customer attempting provider KYC upload with 403", async () => {
    const res = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${customerToken}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "PAN_CARD",
        fileSizeBytes: 100 * 1024,
        mimeType: "image/jpeg",
      });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("PROVIDER_PROFILE_REQUIRED");
  });

  // =========================================================================
  // Test 3: Provider attempting to access another provider's document (IDOR)
  // =========================================================================
  it("Test 3: should reject Provider 2 attempting to confirm or view Provider 1's document (IDOR defense)", async () => {
    // 1. Provider 1 creates upload intent
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "PAN_CARD",
        fileSizeBytes: 80 * 1024,
        mimeType: "image/jpeg",
      });
    const docId = intentRes.body.data.documentId;

    // 2. Provider 2 attempts to confirm Provider 1's document
    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider2Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentId: docId,
      });

    expect(confirmRes.status).toBe(403);
    expect(confirmRes.body.error.code).toBe("FORBIDDEN");

    // 3. Provider 2 attempts to view status of Provider 1's document
    const statusRes = await request(app)
      .get(`/api/v1/providers/documents/${docId}/status`)
      .set("Authorization", `Bearer ${provider2Token}`);

    expect(statusRes.status).toBe(403);
    expect(statusRes.body.error.code).toBe("FORBIDDEN");
  });

  // =========================================================================
  // Test 4: Unsupported file type
  // =========================================================================
  it("Test 4: should reject unsupported file MIME types (e.g. text/html, application/x-msdownload)", async () => {
    const res = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "PAN_CARD",
        fileSizeBytes: 100 * 1024,
        mimeType: "application/x-msdownload", // Executable
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  // =========================================================================
  // Test 5: Incorrect file signature (magic byte mismatch)
  // =========================================================================
  it("Test 5: should reject uploaded object with spoofed or corrupted magic bytes during confirmation", async () => {
    const size = 60 * 1024;
    // 1. Request upload intent for JPEG
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "DRIVING_LICENSE",
        fileSizeBytes: size,
        mimeType: "image/jpeg",
      });
    const { documentId, objectKey } = intentRes.body.data;

    // 2. Put corrupted / text content into storage (missing FF D8 FF)
    const corruptedBuffer = createCorruptedSignatureBuffer(size);
    await storageService.putObject(objectKey, corruptedBuffer, "image/jpeg");

    // 3. Confirm upload
    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(400);
    expect(confirmRes.body.error.code).toBe("INVALID_FILE_SIGNATURE");

    // 4. Verify document in DB is marked REJECTED
    const dbDoc = await prisma.providerDocument.findUnique({ where: { id: documentId } });
    expect(dbDoc?.ingestionStatus).toBe(DocumentIngestionStatus.REJECTED);
  });

  // =========================================================================
  // Test 6: Oversized upload
  // =========================================================================
  it("Test 6: should reject upload intent exceeding the 5MB ceiling", async () => {
    const res = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "PAN_CARD",
        fileSizeBytes: 6 * 1024 * 1024, // 6 MB (over 5 MB limit)
        mimeType: "image/jpeg",
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  // =========================================================================
  // Test 7: Actual object size mismatch
  // =========================================================================
  it("Test 7: should reject confirmation when actual storage size does not match declared pre-signed size", async () => {
    const declaredSize = 80 * 1024;
    const actualSize = 40 * 1024; // Differs from declared size!

    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "VOTER_ID",
        fileSizeBytes: declaredSize,
        mimeType: "image/jpeg",
      });
    const { documentId, objectKey } = intentRes.body.data;

    // Put object with different size
    const buffer = createValidJpegBuffer(actualSize);
    await storageService.putObject(objectKey, buffer, "image/jpeg");

    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(400);
    expect(confirmRes.body.error.code).toBe("SIZE_MISMATCH");

    const dbDoc = await prisma.providerDocument.findUnique({ where: { id: documentId } });
    expect(dbDoc?.ingestionStatus).toBe(DocumentIngestionStatus.REJECTED);
  });

  // =========================================================================
  // Test 8: SHA-256 hash generation
  // =========================================================================
  it("Test 8: should compute and store deterministic 64-character SHA-256 hash on confirmation", async () => {
    const size = 64 * 1024;
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "PAN_CARD",
        fileSizeBytes: size,
        mimeType: "image/jpeg",
      });
    const { documentId, objectKey } = intentRes.body.data;

    const buffer = createValidJpegBuffer(size);
    await storageService.putObject(objectKey, buffer, "image/jpeg");

    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.checksumSha256).toBeDefined();
    expect(confirmRes.body.data.checksumSha256).toMatch(/^[a-f0-9]{64}$/);

    const dbDoc = await prisma.providerDocument.findUnique({ where: { id: documentId } });
    expect(dbDoc?.checksumSha256).toBe(confirmRes.body.data.checksumSha256);
  });

  // =========================================================================
  // Test 9: Successful malware scan (promotion to CLEAN)
  // =========================================================================
  it("Test 9: should promote document to CLEAN and move to clean storage prefix upon passing malware scan", async () => {
    const size = 50 * 1024;
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "PROFILE_SELFIE",
        fileSizeBytes: size,
        mimeType: "image/png",
      });
    const { documentId, objectKey } = intentRes.body.data;

    const pngBuffer = createValidPngBuffer(size);
    await storageService.putObject(objectKey, pngBuffer, "image/png");

    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.data.ingestionStatus).toBe(DocumentIngestionStatus.CLEAN);
    expect(confirmRes.body.data.verificationStatus).toBe(VerificationStatus.PENDING);

    const dbDoc = await prisma.providerDocument.findUnique({ where: { id: documentId } });
    expect(dbDoc?.ingestionStatus).toBe(DocumentIngestionStatus.CLEAN);
    expect(dbDoc?.storageKey).toContain("kyc/clean/");
    expect(dbDoc?.scanResult).toBe("CLEAN");
    expect(dbDoc?.scannedAt).toBeDefined();
  });

  // =========================================================================
  // Test 10: Malware detected (EICAR signature)
  // =========================================================================
  it("Test 10: should reject file, purge binary from storage, and set status to REJECTED when malware is detected", async () => {
    const size = 50 * 1024;
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "TRADE_CERTIFICATE",
        fileSizeBytes: size,
        mimeType: "image/jpeg",
      });
    const { documentId, objectKey } = intentRes.body.data;

    // Put EICAR infected buffer
    const eicarBuf = createEicarBuffer(size);
    await storageService.putObject(objectKey, eicarBuf, "image/jpeg");

    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(400);
    expect(confirmRes.body.error.code).toBe("MALWARE_DETECTED");

    // Verify DB marked REJECTED
    const dbDoc = await prisma.providerDocument.findUnique({ where: { id: documentId } });
    expect(dbDoc?.ingestionStatus).toBe(DocumentIngestionStatus.REJECTED);
    expect(dbDoc?.scanResult).toContain("EICAR");

    // Verify object was deleted from storage
    const storageMeta = await storageService.getObjectMetadata(objectKey);
    expect(storageMeta).toBeNull();
  });

  // =========================================================================
  // Test 11: Scanner unavailable or timeout (FAIL CLOSED)
  // =========================================================================
  it("Test 11: should FAIL CLOSED when malware scanner times out or is unreachable (remains QUARANTINED, never CLEAN)", async () => {
    const size = 50 * 1024;
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "POLICE_VERIFICATION",
        fileSizeBytes: size,
        mimeType: "application/pdf",
      });
    const { documentId, objectKey } = intentRes.body.data;

    const pdfBuffer = createValidPdfBuffer(size);
    await storageService.putObject(objectKey, pdfBuffer, "application/pdf");

    // Simulate scanner timeout
    mockMalwareScanner.setSimulateTimeout(true);

    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(503);
    expect(confirmRes.body.error.code).toBe("SCANNER_UNAVAILABLE");

    // Critical Invariant: Document must remain in QUARANTINED state and NEVER be CLEAN
    const dbDoc = await prisma.providerDocument.findUnique({ where: { id: documentId } });
    expect(dbDoc?.ingestionStatus).toBe(DocumentIngestionStatus.QUARANTINED);
    expect(dbDoc?.scanResult).toContain("SCANNER_TIMEOUT");
  });

  // =========================================================================
  // Test 12: Quarantined document inaccessible via view/download
  // =========================================================================
  it("Test 12: should strictly forbid viewing or downloading documents that are in QUARANTINED or REJECTED state", async () => {
    // Look up the quarantined document from Test 11
    const quarantinedDoc = await prisma.providerDocument.findFirst({
      where: {
        providerId: provider1Id,
        ingestionStatus: DocumentIngestionStatus.QUARANTINED,
      },
    });
    expect(quarantinedDoc).toBeDefined();

    const viewRes = await request(app)
      .get(`/api/v1/providers/documents/${quarantinedDoc!.id}/view`)
      .set("Authorization", `Bearer ${provider1Token}`);

    expect(viewRes.status).toBe(403);
    expect(viewRes.body.error.code).toBe("DOCUMENT_NOT_ACCESSIBLE");
  });

  // =========================================================================
  // Failure Injection & Retry Safety Tests for Document Confirmation
  // =========================================================================
  it("Failure-Injection: should fail closed and keep document in QUARANTINED if destination verification fails after move", async () => {
    const size = 50 * 1024;
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "TRADE_CERTIFICATE",
        fileSizeBytes: size,
        mimeType: "image/jpeg",
      });
    const { documentId, objectKey } = intentRes.body.data;
    const jpegBuffer = createValidJpegBuffer(size);
    await storageService.putObject(objectKey, jpegBuffer, "image/jpeg");

    // Mock storageService.getObjectMetadata to return corrupt/mismatched length on destination check
    const originalGetMeta = storageService.getObjectMetadata.bind(storageService);
    const metaSpy = vi.spyOn(storageService, "getObjectMetadata").mockImplementation(async (key: string) => {
      if (key.includes("kyc/clean/")) {
        // Return mismatched corrupted size on clean verification
        return {
          objectKey: key,
          contentLength: 1234, // mismatch!
          contentType: "image/jpeg",
          etag: '"corrupt"',
          lastModified: new Date(),
        };
      }
      return originalGetMeta(key);
    });

    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(500);
    expect(confirmRes.body.error.code).toBe("STORAGE_VERIFICATION_FAILED");

    // Invariant: Never marked CLEAN when verification fails; remains in QUARANTINED!
    const docInDb = await prisma.providerDocument.findUnique({ where: { id: documentId } });
    expect(docInDb?.ingestionStatus).toBe(DocumentIngestionStatus.QUARANTINED);
    expect(docInDb?.ingestionStatus).not.toBe(DocumentIngestionStatus.CLEAN);

    metaSpy.mockRestore();
  });

  it("Failure-Injection: should fail closed and keep status QUARANTINED when destination has correct size but wrong SHA-256", async () => {
    const size = 50 * 1024;
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "TRADE_CERTIFICATE",
        fileSizeBytes: size,
        mimeType: "image/jpeg",
      });
    const { documentId, objectKey } = intentRes.body.data;
    const jpegBuffer = createValidJpegBuffer(size);
    await storageService.putObject(objectKey, jpegBuffer, "image/jpeg");

    // Intercept getObjectMetadata for clean destination to return mismatched SHA-256 checksum
    const originalGetMeta = storageService.getObjectMetadata.bind(storageService);
    const metaSpy = vi.spyOn(storageService, "getObjectMetadata").mockImplementation(async (key: string) => {
      const meta = await originalGetMeta(key);
      if (meta && key.includes("kyc/clean/")) {
        return {
          ...meta,
          checksumSha256: "0000000000000000000000000000000000000000000000000000000000000000", // Mismatched SHA-256!
        };
      }
      return meta;
    });

    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(500);
    expect(confirmRes.body.error.code).toBe("STORAGE_VERIFICATION_FAILED");

    // Invariant 6: Database status remains QUARANTINED
    const docInDb = await prisma.providerDocument.findUnique({ where: { id: documentId } });
    expect(docInDb?.ingestionStatus).toBe(DocumentIngestionStatus.QUARANTINED);
    expect(docInDb?.ingestionStatus).not.toBe(DocumentIngestionStatus.CLEAN);

    metaSpy.mockRestore();
  });

  it("Failure-Injection: should fail closed and keep status QUARANTINED when destination checksum is missing", async () => {
    const size = 50 * 1024;
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "TRADE_CERTIFICATE",
        fileSizeBytes: size,
        mimeType: "image/jpeg",
      });
    const { documentId, objectKey } = intentRes.body.data;
    const jpegBuffer = createValidJpegBuffer(size);
    await storageService.putObject(objectKey, jpegBuffer, "image/jpeg");

    // Intercept getObjectMetadata for clean destination to return null checksum
    const originalGetMeta = storageService.getObjectMetadata.bind(storageService);
    const metaSpy = vi.spyOn(storageService, "getObjectMetadata").mockImplementation(async (key: string) => {
      const meta = await originalGetMeta(key);
      if (meta && key.includes("kyc/clean/")) {
        return {
          ...meta,
          checksumSha256: null, // Checksum is missing!
        };
      }
      return meta;
    });

    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(500);
    expect(confirmRes.body.error.code).toBe("STORAGE_VERIFICATION_FAILED");

    // Invariant 6: Database status remains QUARANTINED
    const docInDb = await prisma.providerDocument.findUnique({ where: { id: documentId } });
    expect(docInDb?.ingestionStatus).toBe(DocumentIngestionStatus.QUARANTINED);
    expect(docInDb?.ingestionStatus).not.toBe(DocumentIngestionStatus.CLEAN);

    metaSpy.mockRestore();
  });

  it("Failure-Injection: should fail closed on retry when pre-existing destination has mismatched checksum", async () => {
    const size = 50 * 1024;
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "TRADE_CERTIFICATE",
        fileSizeBytes: size,
        mimeType: "image/jpeg",
      });
    const { documentId, objectKey } = intentRes.body.data;
    const jpegBuffer = createValidJpegBuffer(size);
    await storageService.putObject(objectKey, jpegBuffer, "image/jpeg");

    // Pre-create destination in clean storage, but with a different buffer/checksum
    const cleanKey = objectKey.replace("kyc/quarantine/", "kyc/clean/");
    const corruptBuffer = Buffer.alloc(size, 0x77); // same size, different content/checksum
    await storageService.putObject(cleanKey, corruptBuffer, "image/jpeg");

    // Retry confirm must fail closed because cleanKey has mismatched checksum
    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(500);
    expect(confirmRes.body.error.code).toBe("STORAGE_VERIFICATION_FAILED");

    const docInDb = await prisma.providerDocument.findUnique({ where: { id: documentId } });
    expect(docInDb?.ingestionStatus).toBe(DocumentIngestionStatus.QUARANTINED);
    expect(docInDb?.ingestionStatus).not.toBe(DocumentIngestionStatus.CLEAN);
  });

  it("Failure-Injection: should recover cleanly on retry when destination already exists after partial completion", async () => {
    const size = 50 * 1024;
    const intentRes = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "TRADE_CERTIFICATE",
        fileSizeBytes: size,
        mimeType: "image/jpeg",
      });
    const { documentId, objectKey } = intentRes.body.data;
    const jpegBuffer = createValidJpegBuffer(size);
    await storageService.putObject(objectKey, jpegBuffer, "image/jpeg");

    // Pre-create destination in storage to simulate a previous partial run (copy finished, DB failed)
    const cleanKey = objectKey.replace("kyc/quarantine/", "kyc/clean/");
    await storageService.putObject(cleanKey, jpegBuffer, "image/jpeg");

    // Calling confirm now should idempotently detect clean destination, verify it, and succeed
    const confirmRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.success).toBe(true);
    expect(confirmRes.body.data.ingestionStatus).toBe(DocumentIngestionStatus.CLEAN);

    // Calling confirm again on already CLEAN document returns 200 idempotently
    const retryRes = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ documentId });

    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.ingestionStatus).toBe(DocumentIngestionStatus.CLEAN);
  });

  // =========================================================================
  // Test 13: Only CLEAN documents eligible for administrative review
  // =========================================================================
  it("Test 13: should block onboarding submission if documents are quarantined, and promote only CLEAN docs to UNDER_REVIEW", async () => {
    // 1. Set up a clean document for provider 1
    const size = 50 * 1024;
    const cleanDoc = await prisma.providerDocument.create({
      data: {
        providerId: provider1Id,
        documentType: DocumentType.PASSPORT,
        fileUrl: "kyc/clean/test-passport.jpg",
        storageKey: "kyc/clean/test-passport.jpg",
        fileSizeBytes: size,
        mimeType: "image/jpeg",
        checksumSha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        ingestionStatus: DocumentIngestionStatus.CLEAN,
        verificationStatus: VerificationStatus.PENDING,
      },
    });

    // 2. Add an active service and active service area for provider 1 to qualify for submission
    const hub = await prisma.cityHub.findFirst({ where: { isActive: true } });
    const area = await prisma.serviceArea.findFirst({ where: { cityHubId: hub!.id, isActive: true } });
    const service = await prisma.service.findFirst({ where: { isActive: true } });

    await prisma.providerService.create({
      data: {
        providerId: provider1Id,
        serviceId: service!.id,
        customHourlyRate: 250,
        isActive: true,
      },
    });

    await prisma.providerServiceArea.create({
      data: {
        providerId: provider1Id,
        serviceAreaId: area!.id,
      },
    });

    // 3. Provider 1 currently has quarantined document from Test 11 -> submit should fail!
    const failSubmitRes = await request(app)
      .post("/api/v1/providers/onboarding/submit")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ agreeTerms: true });

    expect(failSubmitRes.status).toBe(400);
    expect(failSubmitRes.body.error.code).toBe("DOCUMENTS_NOT_CLEAN");

    // 4. Remove the quarantined and rejected documents so only CLEAN passport remains
    await prisma.providerDocument.deleteMany({
      where: {
        providerId: provider1Id,
        ingestionStatus: { in: [DocumentIngestionStatus.QUARANTINED, DocumentIngestionStatus.REJECTED, DocumentIngestionStatus.UPLOAD_PENDING] },
      },
    });

    // 5. Submit onboarding with clean documents
    const successSubmitRes = await request(app)
      .post("/api/v1/providers/onboarding/submit")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({ agreeTerms: true });

    expect(successSubmitRes.status).toBe(200);
    expect(successSubmitRes.body.success).toBe(true);
    expect(successSubmitRes.body.data.verificationStatus).toBe(VerificationStatus.UNDER_REVIEW);

    // 6. Verify that the clean document was promoted to UNDER_REVIEW (administrative review queue)
    const submittedDoc = await prisma.providerDocument.findUnique({ where: { id: cleanDoc.id } });
    expect(submittedDoc?.verificationStatus).toBe(VerificationStatus.UNDER_REVIEW);
  });

  // =========================================================================
  // Test 14: Provider cannot mark a document VERIFIED
  // =========================================================================
  it("Test 14: should prevent provider from marking a document as VERIFIED through provider endpoints", async () => {
    // Retrieve clean document
    const doc = await prisma.providerDocument.findFirst({
      where: { providerId: provider1Id },
    });
    expect(doc).toBeDefined();

    // Confirm endpoint cannot update verificationStatus
    const res = await request(app)
      .post("/api/v1/providers/documents/confirm")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentId: doc!.id,
        verificationStatus: "VERIFIED", // Malicious injection
      });

    // Zod strict validation rejects unexpected fields
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");

    // Verify DB record status remained UNDER_REVIEW (never VERIFIED)
    const checkDoc = await prisma.providerDocument.findUnique({ where: { id: doc!.id } });
    expect(checkDoc?.verificationStatus).not.toBe(VerificationStatus.VERIFIED);
  });

  // =========================================================================
  // Test 15: Provider cannot inject administrative verification fields
  // =========================================================================
  it("Test 15: should reject injection of admin fields (verifiedBy, verifiedAt, isVerified)", async () => {
    const res = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "PAN_CARD",
        fileSizeBytes: 100 * 1024,
        mimeType: "image/jpeg",
        verifiedAt: new Date().toISOString(),
        verifiedBy: "admin-id-override",
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  // =========================================================================
  // Test 16: List Provider Documents & Data Minimization
  // =========================================================================
  it("Test 16: should list provider's documents without exposing private storage keys or raw identity numbers", async () => {
    const res = await request(app)
      .get("/api/v1/providers/documents")
      .set("Authorization", `Bearer ${provider1Token}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);

    if (res.body.data.length > 0) {
      const first = res.body.data[0];
      expect(first.id).toBeDefined();
      expect(first.documentType).toBeDefined();
      expect(first.ingestionStatus).toBeDefined();
      expect(first.verificationStatus).toBeDefined();
      // Must not leak private storageKey or raw binary URL in listing
      expect(first.storageKey).toBeUndefined();
      expect(first.fileUrl).toBeUndefined();
    }
  });

  // =========================================================================
  // Aadhaar Privacy Guard & Masked Document Workflow Tests
  // =========================================================================
  it("should disable Aadhaar document uploads (AADHAAR_CARD_FRONT, AADHAAR_CARD_BACK) with AADHAAR_UPLOAD_DISABLED pending visual masking workflow", async () => {
    // 1. AADHAAR_CARD_FRONT
    const resFront = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "AADHAAR_CARD_FRONT",
        fileSizeBytes: 100 * 1024,
        mimeType: "image/jpeg",
        documentNumberMasked: "XXXX-XXXX-1234",
      });

    expect(resFront.status).toBe(400);
    expect(resFront.body.error.code).toBe("AADHAAR_UPLOAD_DISABLED");
    expect(resFront.body.error.message).toContain("Aadhaar document uploads are currently disabled");

    // 2. AADHAAR_CARD_BACK
    const resBack = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "AADHAAR_CARD_BACK",
        fileSizeBytes: 100 * 1024,
        mimeType: "image/jpeg",
        documentNumberMasked: "XXXX-XXXX-1234",
      });

    expect(resBack.status).toBe(400);
    expect(resBack.body.error.code).toBe("AADHAAR_UPLOAD_DISABLED");
  });

  it("should strictly reject raw unmasked 12-digit Aadhaar numbers with UNMASKED_AADHAAR_PROHIBITED", async () => {
    const res = await request(app)
      .post("/api/v1/providers/documents/upload-intent")
      .set("Authorization", `Bearer ${provider1Token}`)
      .set("Origin", "http://localhost:3000")
      .send({
        documentType: "PAN_CARD",
        fileSizeBytes: 100 * 1024,
        mimeType: "image/jpeg",
        documentNumberMasked: "548912345678", // Raw unmasked 12 digits!
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("UNMASKED_AADHAAR_PROHIBITED");
  });

  // =========================================================================
  // Retention-Safe Document Deletion Tests
  // =========================================================================
  it("6. should allow normal eligible document soft deletion, preserving database record, metadata and checksum in PostgreSQL", async () => {
    // 1. Create a clean document record
    const doc = await prisma.providerDocument.create({
      data: {
        providerId: provider1Id,
        documentType: DocumentType.PASSPORT,
        fileUrl: "kyc/clean/prov-1/passport.jpg",
        storageKey: "kyc/clean/prov-1/passport.jpg",
        fileSizeBytes: 200 * 1024,
        mimeType: "image/jpeg",
        checksumSha256: "b45c36d2c884e93149df67b075fa05fa65910c22fa45e3cc95e1e5b12854341b",
        ingestionStatus: DocumentIngestionStatus.CLEAN,
        verificationStatus: VerificationStatus.PENDING,
      },
    });

    // 2. Execute deletion
    const delRes = await request(app)
      .delete(`/api/v1/providers/documents/${doc.id}`)
      .set("Authorization", `Bearer ${provider1Token}`);

    expect(delRes.status).toBe(200);
    expect(delRes.body.success).toBe(true);
    expect(delRes.body.data.deletedAt).toBeDefined();

    // 3. Invariant: Database record MUST still exist in PostgreSQL!
    const preservedDoc = await prisma.providerDocument.findUnique({
      where: { id: doc.id },
    });
    expect(preservedDoc).not.toBeNull();
    expect(preservedDoc?.deletedAt).not.toBeNull();
    expect(preservedDoc?.checksumSha256).toBe(doc.checksumSha256);
    expect(preservedDoc?.fileSizeBytes).toBe(doc.fileSizeBytes);
    expect(preservedDoc?.mimeType).toBe(doc.mimeType);
    expect(preservedDoc?.documentType).toBe(DocumentType.PASSPORT);
  });

  it("should exclude soft-deleted documents from provider document listing and secure viewing", async () => {
    // Create soft-deleted doc
    const softDeletedDoc = await prisma.providerDocument.create({
      data: {
        providerId: provider1Id,
        documentType: DocumentType.VOTER_ID,
        fileUrl: "kyc/clean/prov-1/voter.jpg",
        storageKey: "kyc/clean/prov-1/voter.jpg",
        fileSizeBytes: 80 * 1024,
        mimeType: "image/jpeg",
        checksumSha256: "c15c36d2c884e93149df67b075fa05fa65910c22fa45e3cc95e1e5b12854341c",
        ingestionStatus: DocumentIngestionStatus.CLEAN,
        verificationStatus: VerificationStatus.PENDING,
        deletedAt: new Date(),
      },
    });

    // List documents -> must not include softDeletedDoc
    const listRes = await request(app)
      .get("/api/v1/providers/documents")
      .set("Authorization", `Bearer ${provider1Token}`);

    expect(listRes.status).toBe(200);
    const found = listRes.body.data.find((d: { id: string }) => d.id === softDeletedDoc.id);
    expect(found).toBeUndefined();

    // Secure view -> must return 404
    const viewRes = await request(app)
      .get(`/api/v1/providers/documents/${softDeletedDoc.id}/view`)
      .set("Authorization", `Bearer ${provider1Token}`);

    expect(viewRes.status).toBe(404);
  });

    it("1. should allow soft deletion for suspended provider without legal hold (operational suspension)", async () => {
      const doc = await prisma.providerDocument.create({
        data: {
          providerId: provider1Id,
          documentType: DocumentType.TRADE_CERTIFICATE,
          fileUrl: "kyc/clean/prov-1/cert.jpg",
          storageKey: "kyc/clean/prov-1/cert.jpg",
          fileSizeBytes: 50 * 1024,
          mimeType: "image/jpeg",
          checksumSha256: "d25c36d2c884e93149df67b075fa05fa65910c22fa45e3cc95e1e5b12854341d",
          ingestionStatus: DocumentIngestionStatus.CLEAN,
          verificationStatus: VerificationStatus.PENDING,
        },
      });

      // Set provider to suspended without legal hold (operational suspension)
      await prisma.providerProfile.update({
        where: { id: provider1Id },
        data: { isSuspended: true, isLegalHold: false },
      });

      const res = await request(app)
        .delete(`/api/v1/providers/documents/${doc.id}`)
        .set("Authorization", `Bearer ${provider1Token}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.deletedAt).toBeDefined();

      // Verify soft-deleted in DB
      const updated = await prisma.providerDocument.findUnique({ where: { id: doc.id } });
      expect(updated?.deletedAt).not.toBeNull();

      // Reset suspension
      await prisma.providerProfile.update({
        where: { id: provider1Id },
        data: { isSuspended: false },
      });
    });

    it("2. should block document deletion for active provider with legal hold (isLegalHold: true)", async () => {
      const doc = await prisma.providerDocument.create({
        data: {
          providerId: provider1Id,
          documentType: DocumentType.TRADE_CERTIFICATE,
          fileUrl: "kyc/clean/prov-1/cert-active-hold.jpg",
          storageKey: "kyc/clean/prov-1/cert-active-hold.jpg",
          fileSizeBytes: 60 * 1024,
          mimeType: "image/jpeg",
          checksumSha256: "d25c36d2c884e93149df67b075fa05fa65910c22fa45e3cc95e1e5b12854341e",
          ingestionStatus: DocumentIngestionStatus.CLEAN,
          verificationStatus: VerificationStatus.PENDING,
        },
      });

      // Active provider placed under legal hold
      await prisma.providerProfile.update({
        where: { id: provider1Id },
        data: { isSuspended: false, isLegalHold: true },
      });

      const res = await request(app)
        .delete(`/api/v1/providers/documents/${doc.id}`)
        .set("Authorization", `Bearer ${provider1Token}`);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("LEGAL_HOLD_ACTIVE");

      // Reset legal hold
      await prisma.providerProfile.update({
        where: { id: provider1Id },
        data: { isLegalHold: false },
      });
    });

    it("2B. should block document deletion when document itself has document-level legal hold (doc.isLegalHold: true)", async () => {
      const doc = await prisma.providerDocument.create({
        data: {
          providerId: provider1Id,
          documentType: DocumentType.TRADE_CERTIFICATE,
          fileUrl: "kyc/clean/prov-1/cert-doc-hold.jpg",
          storageKey: "kyc/clean/prov-1/cert-doc-hold.jpg",
          fileSizeBytes: 60 * 1024,
          mimeType: "image/jpeg",
          checksumSha256: "d25c36d2c884e93149df67b075fa05fa65910c22fa45e3cc95e1e5b12854341e",
          ingestionStatus: DocumentIngestionStatus.CLEAN,
          verificationStatus: VerificationStatus.PENDING,
          isLegalHold: true, // Document-level legal hold!
        },
      });

      // Provider itself is NOT under legal hold
      await prisma.providerProfile.update({
        where: { id: provider1Id },
        data: { isSuspended: false, isLegalHold: false },
      });

      const res = await request(app)
        .delete(`/api/v1/providers/documents/${doc.id}`)
        .set("Authorization", `Bearer ${provider1Token}`);

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("LEGAL_HOLD_ACTIVE");
    });

      it("3. should block document deletion for suspended provider with legal hold", async () => {
        const doc = await prisma.providerDocument.create({
          data: {
            providerId: provider1Id,
            documentType: DocumentType.TRADE_CERTIFICATE,
            fileUrl: "kyc/clean/prov-1/cert-both.jpg",
            storageKey: "kyc/clean/prov-1/cert-both.jpg",
            fileSizeBytes: 70 * 1024,
            mimeType: "image/jpeg",
            checksumSha256: "d25c36d2c884e93149df67b075fa05fa65910c22fa45e3cc95e1e5b12854341f",
            ingestionStatus: DocumentIngestionStatus.CLEAN,
            verificationStatus: VerificationStatus.PENDING,
          },
        });

        // Both suspended and legal hold
        await prisma.providerProfile.update({
          where: { id: provider1Id },
          data: { isSuspended: true, isLegalHold: true },
        });

        const res = await request(app)
          .delete(`/api/v1/providers/documents/${doc.id}`)
          .set("Authorization", `Bearer ${provider1Token}`);

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe("LEGAL_HOLD_ACTIVE");

        // Reset provider status
        await prisma.providerProfile.update({
          where: { id: provider1Id },
          data: { isSuspended: false, isLegalHold: false },
        });
      });

      it("4. should block document deletion when provider has active engagements / bookings", async () => {
        const doc = await prisma.providerDocument.create({
          data: {
            providerId: provider1Id,
            documentType: DocumentType.TRADE_CERTIFICATE,
            fileUrl: "kyc/clean/prov-1/cert-active-booking.jpg",
            storageKey: "kyc/clean/prov-1/cert-active-booking.jpg",
            fileSizeBytes: 80 * 1024,
            mimeType: "image/jpeg",
            checksumSha256: "d25c36d2c884e93149df67b075fa05fa65910c22fa45e3cc95e1e5b128543420",
            ingestionStatus: DocumentIngestionStatus.CLEAN,
            verificationStatus: VerificationStatus.PENDING,
          },
        });

        const customerUser = await prisma.user.findUnique({ where: { phone: kycCustomerPhone } });
        const hub = await prisma.cityHub.findFirst({ where: { isActive: true } });
        const area = await prisma.serviceArea.findFirst({ where: { cityHubId: hub!.id, isActive: true } });
        const service = await prisma.service.findFirst({ where: { isActive: true } });

        // Create an active ongoing booking assigned to provider1
        const booking = await prisma.booking.create({
          data: {
            bookingReference: "BK-KYC-ACTIVE-TEST",
            customerId: customerUser!.id,
            serviceId: service!.id,
            serviceAreaId: area!.id,
            cityHubId: hub!.id,
            serviceNameSnapshotEn: "Plumbing Service",
            pricingTypeSnapshot: PricingType.FIXED,
            unitSnapshot: "job",
            status: BookingStatus.PROVIDER_ASSIGNED,
            scheduledDate: new Date(),
            scheduledTimeSlot: "10:00 - 12:00",
            addressHouseNo: "B-12",
            addressStreet: "Vibhuti Khand",
            addressArea: "Gomti Nagar",
            addressPincode: "226010",
            baseAmount: 499,
            totalAmount: 499,
            customerPhone: kycCustomerPhone,
            startOtpHash: "dummy-start-hash",
            endOtpHash: "dummy-end-hash",
            assignments: {
              create: {
                providerId: provider1Id,
                status: AssignmentStatus.ASSIGNED,
              },
            },
          },
        });

        const res = await request(app)
          .delete(`/api/v1/providers/documents/${doc.id}`)
          .set("Authorization", `Bearer ${provider1Token}`);

        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe("ACTIVE_ENGAGEMENT_EXISTS");

        // Cleanup active booking and assignment
        await prisma.providerAssignment.deleteMany({ where: { bookingId: booking.id } });
        await prisma.booking.delete({ where: { id: booking.id } });
      });

      it("5. should block document deletion of already VERIFIED documents", async () => {
        const verifiedDoc = await prisma.providerDocument.create({
          data: {
            providerId: provider1Id,
            documentType: DocumentType.POLICE_VERIFICATION,
            fileUrl: "kyc/clean/prov-1/police.jpg",
            storageKey: "kyc/clean/prov-1/police.jpg",
            fileSizeBytes: 120 * 1024,
            mimeType: "image/jpeg",
            checksumSha256: "e35c36d2c884e93149df67b075fa05fa65910c22fa45e3cc95e1e5b12854341e",
            ingestionStatus: DocumentIngestionStatus.CLEAN,
            verificationStatus: VerificationStatus.VERIFIED,
          },
        });

        const res = await request(app)
          .delete(`/api/v1/providers/documents/${verifiedDoc.id}`)
          .set("Authorization", `Bearer ${provider1Token}`);

        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe("VERIFIED_DOCUMENT_IMMUTABLE");
      });
    });
