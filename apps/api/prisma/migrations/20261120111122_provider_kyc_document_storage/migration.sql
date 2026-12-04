-- CreateEnum
CREATE TYPE "DocumentIngestionStatus" AS ENUM ('UPLOAD_PENDING', 'QUARANTINED', 'SCANNING', 'CLEAN', 'REJECTED', 'EXPIRED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DocumentType" ADD VALUE 'AADHAAR_CARD_FRONT';
ALTER TYPE "DocumentType" ADD VALUE 'AADHAAR_CARD_BACK';
ALTER TYPE "DocumentType" ADD VALUE 'PASSPORT';
ALTER TYPE "DocumentType" ADD VALUE 'PROFILE_SELFIE';

-- AlterTable
ALTER TABLE "provider_documents" ADD COLUMN     "checksumSha256" VARCHAR(64),
ADD COLUMN     "fileSizeBytes" INTEGER,
ADD COLUMN     "ingestionStatus" "DocumentIngestionStatus" NOT NULL DEFAULT 'UPLOAD_PENDING',
ADD COLUMN     "mimeType" VARCHAR(50),
ADD COLUMN     "scanResult" VARCHAR(100),
ADD COLUMN     "scannedAt" TIMESTAMPTZ(6),
ADD COLUMN     "storageKey" VARCHAR(255);

-- CreateIndex
CREATE INDEX "provider_documents_providerId_ingestionStatus_idx" ON "provider_documents"("providerId", "ingestionStatus");
