import {
  OtpPurpose,
  UserRole,
  UserStatus,
  VerificationStatus,
  ProviderAvailability,
  OnboardingStep,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { AppError } from "../types";
import {
  hashPassword,
  verifyPassword,
  dummyVerifyPassword,
  generateOtp,
  hashOtp,
  verifyOtpHash,
  generateRandomToken,
  hashToken,
} from "../utils/crypto";
import { generateAccessToken } from "../utils/jwt";
import { getSmsProvider } from "./sms";
import { evaluateOnlineReadiness } from "./dispatch-eligibility.service";

export const TRADE_CATEGORY_HI_MAP: Record<string, string> = {
  PLUMBING: "प्लम्बर / नलसाज",
  ELECTRICAL: "इलेक्ट्रीशियन / बिजली मिस्त्री",
  CARPENTRY: "बढ़ई / कारपेंटर",
  APPLIANCE_REPAIR: "उपकरण मरम्मत तकनीशियन",
  PAINTING: "पेंटर / रंगाई पुताई",
  CLEANING: "सफाई कर्मचारी / डीप क्लीनिंग",
};

export interface RegisterProviderInput {
  phone: string;
  password: string;
  primaryTrade: string;
  fullName?: string;
  email?: string;
  termsAccepted: boolean;
}

export interface VerifyProviderOtpInput {
  phone: string;
  otp: string;
  purpose: OtpPurpose;
  clientInfo?: {
    ipAddress?: string;
    userAgent?: string;
  };
}

export interface LoginProviderPasswordInput {
  phone: string;
  password: string;
  rememberMe?: boolean;
  clientInfo?: {
    ipAddress?: string;
    userAgent?: string;
  };
}

export interface UpdatePersonalDetailsInput {
  fullName: string;
  fatherName?: string;
  gender?: string;
  emergencyPhone?: string;
  avatarUrl?: string;
  ageConfirmed?: boolean;
}

export interface UpdateSkillsInput {
  experienceYears?: number;
  dailyRate?: number;
  hourlyRate?: number;
  selectedServiceIds: string[];
}

export interface UpdateLocationInput {
  cityHubId: string;
  serviceAreaIds: string[];
  workRadiusKm?: number;
}

export class ProviderService {
  private smsProvider = getSmsProvider();
  private static phoneLocks = new Map<string, Promise<void>>();

  private async withPhoneLock<T>(phone: string, fn: () => Promise<T>): Promise<T> {
    const currentLock = ProviderService.phoneLocks.get(phone) || Promise.resolve();
    let release: () => void;
    const newLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    ProviderService.phoneLocks.set(phone, newLock);

    try {
      await currentLock;
      return await fn();
    } finally {
      release!();
      if (ProviderService.phoneLocks.get(phone) === newLock) {
        ProviderService.phoneLocks.delete(phone);
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async getDailyOtpDispatchCount(txOrPrisma: any, cleanPhone: string): Promise<number> {
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const challenges = await txOrPrisma.otpChallenge.findMany({
      where: {
        phone: cleanPhone,
        createdAt: { gte: oneDayAgo },
      },
      select: {
        id: true,
        resendCount: true,
      },
    });

    return challenges.reduce(
      (total: number, c: { resendCount: number }) => total + 1 + (c.resendCount || 0),
      0
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async assertDailyOtpLimitWithLock(tx: any, cleanPhone: string): Promise<void> {
    if (typeof tx.$queryRaw === "function") {
      try {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${"otp_limit:" + cleanPhone}))`;
      } catch {
        // Fallback for mock environments
      }
    }

    const currentCount = await this.getDailyOtpDispatchCount(tx, cleanPhone);

    if (currentCount >= 5) {
      throw new AppError(
        "Daily OTP limit exceeded for this mobile number (maximum 5 per 24 hours). Please try again tomorrow.",
        429,
        "OTP_DAILY_LIMIT_EXCEEDED",
        true,
        { retryAfterHours: 24 }
      );
    }
  }

  private async dispatchSmsSafely(options: {
    cleanPhone: string;
    otp: string;
    purpose: OtpPurpose;
    challengeId?: string;
  }): Promise<void> {
    try {
      await this.smsProvider.sendOtp({
        phone: options.cleanPhone,
        otp: options.otp,
        purpose: options.purpose,
      });
    } catch {
      if (options.challengeId) {
        try {
          await prisma.otpChallenge.delete({
            where: { id: options.challengeId },
          });
        } catch {
          // Best effort cleanup
        }
      }
      throw new AppError(
        "Failed to dispatch SMS verification code due to telecom carrier error. Please try again.",
        502,
        "SMS_DELIVERY_FAILED",
        true
      );
    }
  }

  /**
   * 1. Provider Registration
   * Creates or attaches a ProviderProfile to the User record and dispatches OTP.
   */
  async registerProvider(input: RegisterProviderInput) {
    const cleanPhone = input.phone.replace(/\D/g, "");
    const cleanEmail = input.email ? input.email.trim().toLowerCase() : null;

    return this.withPhoneLock(cleanPhone, async () => {
      const existingUser = await prisma.user.findUnique({
        where: { phone: cleanPhone },
        include: { providerProfile: true, customerProfile: true },
      });

      // Block suspended, soft-deleted, or deactivated accounts
      if (
        existingUser &&
        (existingUser.deletedAt ||
          existingUser.status === UserStatus.SUSPENDED ||
          existingUser.status === UserStatus.INACTIVE)
      ) {
        throw new AppError(
          existingUser.status === UserStatus.SUSPENDED
            ? "Your account has been suspended. Please contact support."
            : "This account is inactive. Please contact support.",
          403,
          existingUser.status === UserStatus.SUSPENDED ? "ACCOUNT_SUSPENDED" : "ACCOUNT_INACTIVE"
        );
      }

      // If already an active provider
      if (existingUser && existingUser.providerProfile && existingUser.status === UserStatus.ACTIVE) {
        throw new AppError(
          "This mobile number is already registered as a service partner. Please sign in.",
          409,
          "PHONE_ALREADY_REGISTERED"
        );
      }

      const hashedPassword = await hashPassword(input.password);
      const otp = generateOtp();
      const otpHash = hashOtp(otp, cleanPhone, OtpPurpose.PROVIDER_REGISTRATION);
      const expiresAt = new Date(Date.now() + env.OTP_EXPIRES_IN_MINUTES * 60 * 1000);

      let userId: string;

      const tradeHi = TRADE_CATEGORY_HI_MAP[input.primaryTrade] || input.primaryTrade;
      const initialName = input.fullName?.trim() || `Partner ${cleanPhone.slice(-4)}`;

      // Execute atomic transaction with per-phone concurrency protection
      const result = await prisma.$transaction(async (tx) => {
        await this.assertDailyOtpLimitWithLock(tx, cleanPhone);

        if (existingUser) {
          userId = existingUser.id;
          await tx.user.update({
            where: { id: existingUser.id },
            data: {
              passwordHash: hashedPassword,
              email: cleanEmail || existingUser.email,
              role: UserRole.PROVIDER,
            },
          });

          if (!existingUser.providerProfile) {
            await tx.providerProfile.create({
              data: {
                userId: existingUser.id,
                fullName: initialName,
                tradeCategory: input.primaryTrade,
                tradeCategoryHi: tradeHi,
                verificationStatus: VerificationStatus.PENDING,
                onboardingStep: OnboardingStep.PERSONAL_DETAILS,
              },
            });
          }
        } else {
          // Brand new user
          const newUser = await tx.user.create({
            data: {
              phone: cleanPhone,
              email: cleanEmail,
              passwordHash: hashedPassword,
              role: UserRole.PROVIDER,
              status: UserStatus.PENDING_VERIFICATION,
              isPhoneVerified: false,
              providerProfile: {
                create: {
                  fullName: initialName,
                  tradeCategory: input.primaryTrade,
                  tradeCategoryHi: tradeHi,
                  verificationStatus: VerificationStatus.PENDING,
                  onboardingStep: OnboardingStep.PERSONAL_DETAILS,
                },
              },
            },
          });
          userId = newUser.id;
        }

        // Invalidate previous unverified registration challenges without deleting history
        await tx.otpChallenge.updateMany({
          where: {
            phone: cleanPhone,
            purpose: OtpPurpose.PROVIDER_REGISTRATION,
            isVerified: false,
          },
          data: {
            expiresAt: new Date(0),
          },
        });

        const challenge = await tx.otpChallenge.create({
          data: {
            userId,
            phone: cleanPhone,
            purpose: OtpPurpose.PROVIDER_REGISTRATION,
            otpHash,
            expiresAt,
            attempts: 0,
            maxAttempts: env.OTP_MAX_ATTEMPTS,
            resendCount: 0,
          },
        });

        return { userId, challengeId: challenge.id };
      });

      await this.dispatchSmsSafely({
        cleanPhone,
        otp,
        purpose: OtpPurpose.PROVIDER_REGISTRATION,
        challengeId: result.challengeId,
      });

      return {
        userId: result.userId,
        phone: cleanPhone,
        status: UserStatus.PENDING_VERIFICATION,
        cooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        expiresInSeconds: env.OTP_EXPIRES_IN_MINUTES * 60,
      };
    });
  }

  /**
   * 2. Verify Provider OTP
   * Verifies code, marks phone verified, establishes session, and returns provider onboarding state.
   */
  async verifyProviderOtp(input: VerifyProviderOtpInput) {
    const cleanPhone = input.phone.replace(/\D/g, "");
    const cleanOtp = input.otp.trim();

    return this.withPhoneLock(cleanPhone, async () => {
      const challenge = await prisma.otpChallenge.findFirst({
        where: {
          phone: cleanPhone,
          purpose: input.purpose,
          isVerified: false,
        },
        orderBy: { createdAt: "desc" },
      });

      if (!challenge) {
        throw new AppError(
          "No active verification request found. Please request a new OTP code.",
          400,
          "OTP_NOT_FOUND"
        );
      }

      if (new Date() > challenge.expiresAt) {
        throw new AppError(
          "Verification code has expired. Please request a new OTP.",
          400,
          "OTP_EXPIRED"
        );
      }

      if (challenge.attempts >= challenge.maxAttempts) {
        throw new AppError(
          "Maximum verification attempts exceeded. Please request a new OTP.",
          429,
          "MAX_ATTEMPTS_EXCEEDED"
        );
      }

      const isValid = verifyOtpHash(cleanOtp, cleanPhone, input.purpose, challenge.otpHash);

      if (!isValid) {
        const updated = await prisma.otpChallenge.update({
          where: { id: challenge.id },
          data: { attempts: { increment: 1 } },
        });
        const remaining = updated.maxAttempts - updated.attempts;
        throw new AppError(
          `Invalid verification code. ${remaining} attempt(s) remaining.`,
          400,
          "INVALID_OTP",
          true,
          { remainingAttempts: remaining }
        );
      }

      const rawRefreshToken = generateRandomToken(48);
      const tokenHash = hashToken(rawRefreshToken);
      const familyId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      const result = await prisma.$transaction(async (tx) => {
        await tx.otpChallenge.update({
          where: { id: challenge.id },
          data: {
            isVerified: true,
            verifiedAt: new Date(),
          },
        });

        const user = await tx.user.findUnique({
          where: { phone: cleanPhone },
          include: { providerProfile: true },
        });

        if (!user) {
          throw new AppError("User account not found.", 404, "USER_NOT_FOUND");
        }

        const updatedUser = await tx.user.update({
          where: { id: user.id },
          data: {
            isPhoneVerified: true,
            status: user.status === UserStatus.PENDING_VERIFICATION ? UserStatus.ACTIVE : user.status,
            role: user.role === UserRole.CUSTOMER ? UserRole.PROVIDER : user.role,
            lastLoginAt: new Date(),
          },
          include: { providerProfile: true },
        });

        // Ensure providerProfile exists
        let providerProfile = updatedUser.providerProfile;
        if (!providerProfile) {
          providerProfile = await tx.providerProfile.create({
            data: {
              userId: updatedUser.id,
              fullName: `Partner ${cleanPhone.slice(-4)}`,
              tradeCategory: "OTHER",
              tradeCategoryHi: "अन्य सेवा",
              verificationStatus: VerificationStatus.PENDING,
              onboardingStep: OnboardingStep.PERSONAL_DETAILS,
            },
          });
        }

        const session = await tx.refreshToken.create({
          data: {
            userId: updatedUser.id,
            tokenHash,
            familyId,
            expiresAt,
            deviceInfo: input.clientInfo?.userAgent || null,
            ipAddress: input.clientInfo?.ipAddress || null,
          },
        });

        return { user: updatedUser, provider: providerProfile, session };
      });

      const accessToken = generateAccessToken({
        sub: result.user.id,
        role: result.user.role,
        status: result.user.status,
        sessionId: result.session.id,
        tokenVersion: result.user.tokenVersion,
      });

      const progress = this.calculateOnboardingProgress(result.provider.onboardingStep);

      return {
        accessToken,
        refreshToken: rawRefreshToken,
        expiresIn: 900,
        user: {
          id: result.user.id,
          phone: result.user.phone,
          email: result.user.email,
          role: result.user.role,
          status: result.user.status,
          isPhoneVerified: result.user.isPhoneVerified,
        },
        provider: {
          id: result.provider.id,
          fullName: result.provider.fullName,
          tradeCategory: result.provider.tradeCategory,
          verificationStatus: result.provider.verificationStatus,
          availability: result.provider.availability,
          isSuspended: result.provider.isSuspended,
        },
        onboarding: {
          currentStep: result.provider.onboardingStep,
          progressPercent: progress,
        },
      };
    });
  }

  /**
   * 3. Provider Password Login
   */
  async loginProviderPassword(input: LoginProviderPasswordInput) {
    const cleanPhone = input.phone.replace(/\D/g, "");

    const user = await prisma.user.findUnique({
      where: { phone: cleanPhone },
      include: { providerProfile: true },
    });

    if (!user || !user.passwordHash) {
      await dummyVerifyPassword(input.password);
      throw new AppError("Invalid mobile number or password.", 401, "INVALID_CREDENTIALS");
    }

    if (!user.providerProfile) {
      throw new AppError(
        "This account is not registered as a service partner. Please sign up as a partner.",
        403,
        "PROVIDER_PROFILE_REQUIRED"
      );
    }

    if (user.deletedAt || user.status === UserStatus.INACTIVE) {
      throw new AppError(
        "This account is inactive. Please contact partner support.",
        403,
        "ACCOUNT_INACTIVE"
      );
    }

    if (user.status === UserStatus.SUSPENDED) {
      throw new AppError(
        "Your account has been suspended. Please contact partner support.",
        403,
        "ACCOUNT_SUSPENDED"
      );
    }

    if (user.status === UserStatus.PENDING_VERIFICATION) {
      throw new AppError(
        "Mobile number is not verified. Please complete OTP verification.",
        403,
        "PHONE_NOT_VERIFIED"
      );
    }

    if (user.lockoutUntil && user.lockoutUntil > new Date()) {
      const waitMinutes = Math.ceil((user.lockoutUntil.getTime() - Date.now()) / (60 * 1000));
      throw new AppError(
        `Account temporarily locked due to multiple failed login attempts. Try again in ${waitMinutes} minute(s).`,
        429,
        "ACCOUNT_LOCKED",
        true,
        { lockoutMinutesRemaining: waitMinutes }
      );
    }

    const isMatch = await verifyPassword(user.passwordHash, input.password);

    if (!isMatch) {
      const newAttempts = user.failedLoginAttempts + 1;
      let lockoutDate: Date | null = null;
      if (newAttempts >= 5) {
        lockoutDate = new Date(Date.now() + 15 * 60 * 1000);
      }
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: newAttempts,
          lockoutUntil: lockoutDate,
        },
      });
      throw new AppError("Invalid mobile number or password.", 401, "INVALID_CREDENTIALS");
    }

    // Reset failed login attempts
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockoutUntil: null,
        lastLoginAt: new Date(),
        lastLoginIp: input.clientInfo?.ipAddress || null,
      },
    });

    const rawRefreshToken = generateRandomToken(48);
    const tokenHash = hashToken(rawRefreshToken);
    const familyId = crypto.randomUUID();
    const rememberDays = input.rememberMe ? 30 : 7;
    const expiresAt = new Date(Date.now() + rememberDays * 24 * 60 * 60 * 1000);

    const session = await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash,
        familyId,
        expiresAt,
        deviceInfo: input.clientInfo?.userAgent || null,
        ipAddress: input.clientInfo?.ipAddress || null,
      },
    });

    const accessToken = generateAccessToken({
      sub: user.id,
      role: user.role,
      status: user.status,
      sessionId: session.id,
      tokenVersion: user.tokenVersion,
    });

    const progress = this.calculateOnboardingProgress(user.providerProfile.onboardingStep);

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: 900,
      user: {
        id: user.id,
        phone: user.phone,
        email: user.email,
        role: user.role,
        status: user.status,
        isPhoneVerified: user.isPhoneVerified,
      },
      provider: {
        id: user.providerProfile.id,
        fullName: user.providerProfile.fullName,
        tradeCategory: user.providerProfile.tradeCategory,
        verificationStatus: user.providerProfile.verificationStatus,
        availability: user.providerProfile.availability,
        isSuspended: user.providerProfile.isSuspended,
      },
      onboarding: {
        currentStep: user.providerProfile.onboardingStep,
        progressPercent: progress,
      },
    };
  }

  /**
   * 4. Resend Provider OTP
   */
  async resendProviderOtp(phone: string, purpose: OtpPurpose) {
    const cleanPhone = phone.replace(/\D/g, "");

    return this.withPhoneLock(cleanPhone, async () => {
      const challenge = await prisma.otpChallenge.findFirst({
        where: {
          phone: cleanPhone,
          purpose,
          isVerified: false,
        },
        orderBy: { createdAt: "desc" },
      });

      if (!challenge) {
        throw new AppError(
          "No pending verification session. Please initiate registration or login first.",
          400,
          "OTP_NOT_FOUND"
        );
      }

      const elapsedMs = Date.now() - challenge.lastSentAt.getTime();
      const cooldownMs = env.OTP_RESEND_COOLDOWN_SECONDS * 1000;
      if (elapsedMs < cooldownMs) {
        const remainingSec = Math.ceil((cooldownMs - elapsedMs) / 1000);
        throw new AppError(
          `Please wait ${remainingSec} second(s) before requesting a new OTP.`,
          429,
          "COOLDOWN_ACTIVE",
          true,
          { retryAfterSeconds: remainingSec }
        );
      }

      if (challenge.resendCount >= challenge.maxResends) {
        throw new AppError(
          "Maximum OTP resend limit reached for this session. Please wait for the code to expire.",
          429,
          "MAX_RESENDS_EXCEEDED"
        );
      }

      const newOtp = generateOtp();
      const newOtpHash = hashOtp(newOtp, cleanPhone, purpose);
      const newExpiresAt = new Date(Date.now() + env.OTP_EXPIRES_IN_MINUTES * 60 * 1000);

      await prisma.$transaction(async (tx) => {
        await this.assertDailyOtpLimitWithLock(tx, cleanPhone);

        await tx.otpChallenge.update({
          where: { id: challenge.id },
          data: {
            otpHash: newOtpHash,
            expiresAt: newExpiresAt,
            attempts: 0,
            resendCount: { increment: 1 },
            lastSentAt: new Date(),
          },
        });
      });

      await this.dispatchSmsSafely({
        cleanPhone,
        otp: newOtp,
        purpose,
        challengeId: challenge.id,
      });

      return {
        phone: cleanPhone,
        resendsRemaining: challenge.maxResends - (challenge.resendCount + 1),
        cooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        expiresInSeconds: env.OTP_EXPIRES_IN_MINUTES * 60,
      };
    });
  }

  /**
   * 5. Get Provider Profile (Full Data for Provider Self-View)
   */
  async getProviderProfile(userId: string) {
    const provider = await prisma.providerProfile.findUnique({
      where: { userId },
      include: {
        services: {
          include: {
            service: {
              select: {
                id: true,
                nameEn: true,
                nameHi: true,
                price: true,
                category: { select: { nameEn: true, nameHi: true } },
              },
            },
          },
        },
        serviceAreas: {
          include: {
            serviceArea: {
              select: {
                id: true,
                localityNameEn: true,
                localityNameHi: true,
                pincode: true,
                cityHub: { select: { id: true, nameEn: true, nameHi: true } },
              },
            },
          },
        },
        documents: {
          select: {
            id: true,
            documentType: true,
            documentNumberMasked: true,
            verificationStatus: true,
            rejectionReason: true,
            createdAt: true,
          },
        },
      },
    });

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "NOT_FOUND");
    }

    return provider;
  }

  /**
   * 6. Step 2: Update Personal Details
   * DPDP Data Minimization: fatherName and gender are optional;
   * emergencyPhone is optional at Step 2 but verified before dispatch;
   * full DOB is deferred per legal counsel instructions.
   */
  async updatePersonalDetails(userId: string, input: UpdatePersonalDetailsInput) {
    const provider = await prisma.providerProfile.findUnique({
      where: { userId },
    });

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "NOT_FOUND");
    }

    const updated = await prisma.providerProfile.update({
      where: { userId },
      data: {
        fullName: input.fullName.trim(),
        fatherName: input.fatherName?.trim() || null,
        gender: input.gender || null,
        emergencyPhone: input.emergencyPhone ? input.emergencyPhone.replace(/\D/g, "") : null,
        avatarUrl: input.avatarUrl || provider.avatarUrl,
        onboardingStep:
          provider.onboardingStep === OnboardingStep.PERSONAL_DETAILS
            ? OnboardingStep.SKILLS_AND_RATES
            : provider.onboardingStep,
      },
    });

    return {
      provider: updated,
      nextStep: updated.onboardingStep,
      progressPercent: this.calculateOnboardingProgress(updated.onboardingStep),
    };
  }

  /**
   * 7. Step 3: Update Skills & Service Selection
   */
  async updateSkills(userId: string, input: UpdateSkillsInput) {
    const provider = await prisma.providerProfile.findUnique({
      where: { userId },
    });

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "NOT_FOUND");
    }

    // Verify services exist
    const services = await prisma.service.findMany({
      where: { id: { in: input.selectedServiceIds } },
    });

    if (services.length !== input.selectedServiceIds.length) {
      throw new AppError("One or more selected services do not exist.", 400, "INVALID_SERVICES");
    }

    await prisma.$transaction(async (tx) => {
      // Update provider general stats
      await tx.providerProfile.update({
        where: { userId },
        data: {
          experienceYears: input.experienceYears ?? provider.experienceYears,
          dailyRate: input.dailyRate ?? provider.dailyRate,
          hourlyRate: input.hourlyRate ?? provider.hourlyRate,
          onboardingStep:
            provider.onboardingStep === OnboardingStep.SKILLS_AND_RATES ||
            provider.onboardingStep === OnboardingStep.PERSONAL_DETAILS
              ? OnboardingStep.SERVICE_AREAS
              : provider.onboardingStep,
        },
      });

      // Clear existing service mappings and insert new ones
      await tx.providerService.deleteMany({
        where: { providerId: provider.id },
      });

      await tx.providerService.createMany({
        data: input.selectedServiceIds.map((serviceId) => ({
          providerId: provider.id,
          serviceId,
          isActive: true,
        })),
      });
    });

    const updated = await this.getProviderProfile(userId);

    return {
      provider: updated,
      nextStep: updated.onboardingStep,
      progressPercent: this.calculateOnboardingProgress(updated.onboardingStep),
    };
  }

  /**
   * 8. Step 4 / Location: Update Service Area & Hub Selection
   */
  async updateLocation(userId: string, input: UpdateLocationInput) {
    const provider = await prisma.providerProfile.findUnique({
      where: { userId },
    });

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "NOT_FOUND");
    }

    // Validate CityHub
    const cityHub = await prisma.cityHub.findUnique({
      where: { id: input.cityHubId },
    });

    if (!cityHub || !cityHub.isActive) {
      throw new AppError("Selected City Hub is not active or invalid.", 400, "INVALID_CITY_HUB");
    }

    // Validate ServiceAreas belong to this CityHub
    const areas = await prisma.serviceArea.findMany({
      where: {
        id: { in: input.serviceAreaIds },
        cityHubId: input.cityHubId,
        isActive: true,
      },
    });

    if (areas.length !== input.serviceAreaIds.length) {
      throw new AppError(
        "One or more selected localities do not belong to the selected City Hub.",
        400,
        "INVALID_SERVICE_AREAS"
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.providerProfile.update({
        where: { userId },
        data: {
          workRadiusKm: input.workRadiusKm ?? provider.workRadiusKm,
          onboardingStep:
            provider.onboardingStep === OnboardingStep.SERVICE_AREAS ||
            provider.onboardingStep === OnboardingStep.PERSONAL_DETAILS ||
            provider.onboardingStep === OnboardingStep.SKILLS_AND_RATES
              ? OnboardingStep.DOCUMENT_KYC
              : provider.onboardingStep,
        },
      });

      await tx.providerServiceArea.deleteMany({
        where: { providerId: provider.id },
      });

      await tx.providerServiceArea.createMany({
        data: input.serviceAreaIds.map((serviceAreaId, index) => ({
          providerId: provider.id,
          serviceAreaId,
          isPrimary: index === 0,
        })),
      });
    });

    const updated = await this.getProviderProfile(userId);

    return {
      provider: updated,
      nextStep: updated.onboardingStep,
      progressPercent: this.calculateOnboardingProgress(updated.onboardingStep),
    };
  }

  /**
   * 9. Onboarding Status & Checklist
   */
  async getOnboardingStatus(userId: string) {
    const provider = await prisma.providerProfile.findUnique({
      where: { userId },
      include: {
        services: true,
        serviceAreas: true,
        documents: true,
      },
    });

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "NOT_FOUND");
    }

    const hasPersonalDetails = Boolean(provider.fullName && provider.fullName.length >= 2);
    const hasSkills = provider.services.length > 0;
    const hasLocation = provider.serviceAreas.length > 0;
    const hasEmergencyContact = Boolean(provider.emergencyPhone && provider.emergencyPhone.length === 10);

    const completedSteps: string[] = [];
    if (hasPersonalDetails) completedSteps.push("PERSONAL_DETAILS");
    if (hasSkills) completedSteps.push("SKILLS_AND_RATES");
    if (hasLocation) completedSteps.push("SERVICE_AREAS");
    if (provider.onboardingStep === OnboardingStep.COMPLETED) completedSteps.push("COMPLETED");

    const canSubmit = hasPersonalDetails && hasSkills && hasLocation;

    return {
      currentStep: provider.onboardingStep,
      completedSteps,
      progressPercent: this.calculateOnboardingProgress(provider.onboardingStep),
      verificationStatus: provider.verificationStatus,
      canSubmit,
      hasEmergencyContact,
      isSuspended: provider.isSuspended,
      availability: provider.availability,
    };
  }

  /**
   * 10. Submit Onboarding Application
   * Transitions provider to UNDER_REVIEW.
   */
  async submitOnboarding(userId: string, agreeTerms: boolean) {
    if (!agreeTerms) {
      throw new AppError(
        "You must accept the partner agreement and platform declarations.",
        400,
        "TERMS_REQUIRED"
      );
    }

    const provider = await prisma.providerProfile.findUnique({
      where: { userId },
      include: {
        services: true,
        serviceAreas: true,
        documents: {
          where: { deletedAt: null },
        },
      },
    });

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "NOT_FOUND");
    }

    if (provider.services.length === 0) {
      throw new AppError(
        "You must select at least one active trade service before submitting.",
        400,
        "SERVICES_REQUIRED"
      );
    }

    if (provider.serviceAreas.length === 0) {
      throw new AppError(
        "You must select at least one service locality before submitting.",
        400,
        "LOCALITIES_REQUIRED"
      );
    }

    // Invariant: If documents are uploaded, all active documents must be in CLEAN ingestion status.
    // Quarantined, scanning, or rejected documents cannot enter administrative review.
    const nonCleanDocs = provider.documents.filter(
      (d) => d.ingestionStatus !== "CLEAN"
    );
    if (nonCleanDocs.length > 0) {
      const isScanningOrQuarantined = nonCleanDocs.some(
        (d) => d.ingestionStatus === "QUARANTINED" || d.ingestionStatus === "SCANNING"
      );
      if (isScanningOrQuarantined) {
        throw new AppError(
          "One or more KYC documents are currently quarantined or undergoing malware scanning. Only clean documents may enter administrative review.",
          400,
          "DOCUMENTS_NOT_CLEAN"
        );
      }
      throw new AppError(
        "One or more KYC documents failed validation or malware scanning. Upload clean replacements before submitting.",
        400,
        "DOCUMENTS_NOT_CLEAN"
      );
    }

    // Transition all CLEAN documents to UNDER_REVIEW (administrative review queue)
    await prisma.providerDocument.updateMany({
      where: {
        providerId: provider.id,
        deletedAt: null,
        ingestionStatus: "CLEAN",
        verificationStatus: VerificationStatus.PENDING,
      },
      data: {
        verificationStatus: VerificationStatus.UNDER_REVIEW,
      },
    });

    const updated = await prisma.providerProfile.update({
      where: { userId },
      data: {
        onboardingStep: OnboardingStep.COMPLETED,
        onboardingCompletedAt: new Date(),
        verificationStatus: VerificationStatus.UNDER_REVIEW,
      },
    });

    return {
      success: true,
      verificationStatus: updated.verificationStatus,
      onboardingStep: updated.onboardingStep,
      message: "Partner onboarding application submitted successfully. Lucknow operations review in progress.",
    };
  }

  /**
   * 11. Update Availability (Toggle ONLINE / OFFLINE)
   * Strictly enforces safety invariants before permitting ONLINE status.
   */
  async updateAvailability(userId: string, availability: ProviderAvailability) {
    const provider = await prisma.providerProfile.findUnique({
      where: { userId },
      include: {
        user: { select: { status: true } },
        services: { where: { isActive: true }, select: { id: true, serviceId: true } },
        serviceAreas: {
          include: {
            serviceArea: {
              include: { cityHub: true },
            },
          },
        },
      },
    });

    if (!provider) {
      throw new AppError("Provider profile not found.", 404, "NOT_FOUND");
    }

    if (availability === ProviderAvailability.ONLINE) {
      const activeAreasWithActiveHub = provider.serviceAreas.filter(
        (psa) => psa.serviceArea.isActive && psa.serviceArea.cityHub.isActive
      );

      const readiness = evaluateOnlineReadiness({
        verificationStatus: provider.verificationStatus,
        isSuspended: provider.isSuspended || Boolean(provider.deactivatedAt),
        userStatus: provider.user.status,
        emergencyPhone: provider.emergencyPhone,
        activeServiceCount: provider.services.length,
        activeServiceAreaCountWithActiveHub: activeAreasWithActiveHub.length,
      });

      if (!readiness.canGoOnline) {
        if (readiness.failedPrerequisites.includes("PREREQUISITE_1_NOT_VERIFIED")) {
          throw new AppError(
            "Your account is under review or not yet verified. Only verified partners can go online.",
            403,
            "PROVIDER_NOT_VERIFIED"
          );
        }
        if (readiness.failedPrerequisites.includes("PREREQUISITE_2_NOT_ACTIVE_OR_SUSPENDED")) {
          throw new AppError(
            "Your provider account is currently suspended or inactive.",
            403,
            "ACCOUNT_SUSPENDED"
          );
        }
        if (readiness.failedPrerequisites.includes("PREREQUISITE_3_EMERGENCY_CONTACT_MISSING")) {
          throw new AppError(
            "A valid 10-digit emergency contact phone number is required before you can go online.",
            400,
            "EMERGENCY_CONTACT_REQUIRED"
          );
        }
        if (readiness.failedPrerequisites.includes("PREREQUISITE_4_NO_ACTIVE_SERVICES")) {
          throw new AppError(
            "At least one active trade service mapping is required before you can go online.",
            400,
            "ACTIVE_SERVICE_REQUIRED"
          );
        }
        if (readiness.failedPrerequisites.includes("PREREQUISITE_5_NO_ACTIVE_SERVICE_AREAS_OR_HUB")) {
          throw new AppError(
            "At least one active service area in an operational City Hub is required before you can go online.",
            400,
            "ACTIVE_SERVICE_AREA_REQUIRED"
          );
        }
      }
    }

    const updated = await prisma.providerProfile.update({
      where: { userId },
      data: { availability },
    });

    return {
      availability: updated.availability,
      verificationStatus: updated.verificationStatus,
      isSuspended: updated.isSuspended,
    };
  }

  private calculateOnboardingProgress(step: OnboardingStep): number {
    switch (step) {
      case OnboardingStep.PERSONAL_DETAILS:
        return 20;
      case OnboardingStep.SKILLS_AND_RATES:
        return 40;
      case OnboardingStep.SERVICE_AREAS:
        return 60;
      case OnboardingStep.DOCUMENT_KYC:
        return 80;
      case OnboardingStep.COMPLETED:
        return 100;
      default:
        return 20;
    }
  }
}

export const providerService = new ProviderService();
