-- AlterTable
ALTER TABLE "provider_documents" ADD COLUMN     "isLegalHold" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "provider_profiles" ADD COLUMN     "isLegalHold" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "provider_documents_isLegalHold_idx" ON "provider_documents"("isLegalHold");

-- CreateIndex
CREATE INDEX "provider_profiles_isLegalHold_idx" ON "provider_profiles"("isLegalHold");
