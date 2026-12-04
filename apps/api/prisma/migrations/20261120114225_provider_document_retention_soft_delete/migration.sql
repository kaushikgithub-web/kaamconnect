-- AlterTable
ALTER TABLE "provider_documents" ADD COLUMN     "deletedAt" TIMESTAMPTZ(6);

-- CreateIndex
CREATE INDEX "provider_documents_providerId_deletedAt_idx" ON "provider_documents"("providerId", "deletedAt");

-- CreateIndex
CREATE INDEX "provider_documents_deletedAt_idx" ON "provider_documents"("deletedAt");
