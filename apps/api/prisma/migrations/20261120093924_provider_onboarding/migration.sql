-- CreateEnum
CREATE TYPE "OnboardingStep" AS ENUM ('PERSONAL_DETAILS', 'SKILLS_AND_RATES', 'SERVICE_AREAS', 'DOCUMENT_KYC', 'COMPLETED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OtpPurpose" ADD VALUE 'PROVIDER_REGISTRATION';
ALTER TYPE "OtpPurpose" ADD VALUE 'PROVIDER_LOGIN';
ALTER TYPE "OtpPurpose" ADD VALUE 'PROVIDER_PASSWORD_RESET';

-- AlterEnum
ALTER TYPE "VerificationStatus" ADD VALUE 'UNDER_REVIEW';

-- AlterTable
ALTER TABLE "provider_profiles" ADD COLUMN     "deactivatedAt" TIMESTAMPTZ(6),
ADD COLUMN     "emergencyPhone" VARCHAR(15),
ADD COLUMN     "fatherName" VARCHAR(120),
ADD COLUMN     "gender" VARCHAR(20),
ADD COLUMN     "onboardingCompletedAt" TIMESTAMPTZ(6),
ADD COLUMN     "onboardingStep" "OnboardingStep" NOT NULL DEFAULT 'PERSONAL_DETAILS';

-- CreateIndex
CREATE INDEX "provider_profiles_onboardingStep_idx" ON "provider_profiles"("onboardingStep");
