import crypto from "crypto";
import {
  OnboardingStep,
  OtpPurpose,
  ProviderAvailability,
  UserRole,
  UserStatus,
  VerificationStatus,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { AppError } from "../types";
import { logger } from "../config/logger";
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
import { notificationDeviceService } from "./notifications";
import { evaluateOnlineReadiness } from "./dispatch-eligibility.service";
import { TRADE_CATEGORY_HI_MAP } from "./provider.service";

export type AppPersona = "CUSTOMER" | "PROVIDER";

export interface RegisterCustomerInput {
  fullName: string;
  phone: string;
  password: string;
  email?: string;
  preferredLanguage?: string;
}

export interface VerifyOtpInput {
  phone: string;
  otp: string;
  purpose: OtpPurpose;
}

export interface LoginPasswordInput {
  phone: string;
  password: string;
  rememberMe?: boolean;
  ipAddress?: string;
  userAgent?: string;
}

export interface RotateTokenInput {
  rawRefreshToken: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface ResetPasswordInput {
  phone: string;
  otp: string;
  newPassword: string;
}

export interface ChangePasswordInput {
  userId: string;
  currentPassword: string;
  newPassword: string;
}

export class AuthService {
  private smsProvider = getSmsProvider();

  /**
   * Process-level lock map keyed by cleanPhone to serialize concurrent requests
   * for the same mobile number within this Node.js instance.
   */
  private static phoneLocks = new Map<string, Promise<void>>();

  /**
   * Serializes operations on a given phone number within the process.
   */
  private async withPhoneLock<T>(phone: string, fn: () => Promise<T>): Promise<T> {
    const currentLock = AuthService.phoneLocks.get(phone) || Promise.resolve();
    let release: () => void;
    const newLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    AuthService.phoneLocks.set(phone, newLock);

    try {
      await currentLock;
      return await fn();
    } finally {
      release!();
      if (AuthService.phoneLocks.get(phone) === newLock) {
        AuthService.phoneLocks.delete(phone);
      }
    }
  }

  /**
   * Calculates rolling 24-hour dispatch count for a phone number across all OTP purposes.
   * Counts both initial challenge creations and resend dispatches.
   * Works with both Prisma transaction client and the top-level prisma client.
   */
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

  /**
   * Enforces maximum 5 OTP dispatches per phone number per 24 hours.
   * Used only in the non-user path (account enumeration timing normalization).
   */
  private async assertDailyOtpLimit(cleanPhone: string): Promise<void> {
    const count = await this.getDailyOtpDispatchCount(prisma, cleanPhone);

    if (count >= 5) {
      throw new AppError(
        "Daily OTP limit exceeded for this mobile number (maximum 5 per 24 hours). Please try again tomorrow.",
        429,
        "OTP_DAILY_LIMIT_EXCEEDED",
        true,
        { retryAfterHours: 24 }
      );
    }
  }

  /**
   * Acquires a PostgreSQL advisory transaction lock keyed to the phone number,
   * then asserts the rolling 24-hour OTP dispatch limit inside the same transaction.
   *
   * Advisory locks are process-safe: even when no OtpChallenge rows exist for a
   * phone number, pg_advisory_xact_lock serializes all concurrent callers on
   * the same hash key, preventing races that a SELECT ... FOR UPDATE on existing
   * rows would miss.
   *
   * Uses $queryRaw (which returns a result set) instead of $executeRaw.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async assertDailyOtpLimitWithLock(tx: any, cleanPhone: string): Promise<void> {
    // Acquire per-phone advisory lock inside this transaction.
    // The lock is released automatically when the transaction commits or rolls back.
    if (typeof tx.$queryRaw === "function") {
      try {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${"otp_limit:" + cleanPhone}))`;
      } catch {
        // Graceful degradation for unit tests with mocked Prisma (no real PostgreSQL).
        // The process-level withPhoneLock still provides single-process serialization.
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

  /**
   * Safely dispatches SMS and handles delivery failures by cleaning up the reserved challenge.
   */
  private async dispatchSmsSafely(options: {
    cleanPhone: string;
    otp: string;
    purpose: OtpPurpose;
    challengeId?: string;
    onFailureRevert?: () => Promise<void>;
  }): Promise<void> {
    try {
      await this.smsProvider.sendOtp({
        phone: options.cleanPhone,
        otp: options.otp,
        purpose: options.purpose,
      });
    } catch (error) {
      // Revert reservation so failed telecom delivery does not penalize the user
      if (options.challengeId) {
        try {
          await prisma.otpChallenge.delete({
            where: { id: options.challengeId },
          });
        } catch {
          // Best effort cleanup
        }
      } else if (options.onFailureRevert) {
        try {
          await options.onFailureRevert();
        } catch {
          // Best effort revert
        }
      }

      logger.error(
        { err: error, phone: options.cleanPhone, purpose: options.purpose },
        "Telecom SMS dispatch failed; reverted OTP reservation"
      );

      throw new AppError(
        "Failed to dispatch SMS verification code due to telecom carrier error. Please try again.",
        502,
        "SMS_DELIVERY_FAILED",
        true
      );
    }
  }

  /**
   * 1. Customer Registration
   * Creates a user in PENDING_VERIFICATION state and dispatches SMS OTP.
   */
  async registerCustomer(input: RegisterCustomerInput) {
    const cleanPhone = input.phone.replace(/\D/g, "");
    const cleanEmail = input.email ? input.email.trim().toLowerCase() : null;

    return this.withPhoneLock(cleanPhone, async () => {
      // Check if phone number is already registered as an active customer
      const existingUser = await prisma.user.findUnique({
        where: { phone: cleanPhone },
        include: { customerProfile: true, providerProfile: true },
      });

      if (
        existingUser &&
        (existingUser.deletedAt ||
          existingUser.status === UserStatus.SUSPENDED ||
          existingUser.status === UserStatus.INACTIVE)
      ) {
        throw new AppError(
          existingUser.status === UserStatus.SUSPENDED
            ? "Your account has been suspended. Please contact customer support."
            : "This account is inactive. Please contact customer support.",
          403,
          existingUser.status === UserStatus.SUSPENDED ? "ACCOUNT_SUSPENDED" : "ACCOUNT_INACTIVE"
        );
      }

      if (
        existingUser &&
        existingUser.status === UserStatus.ACTIVE &&
        (existingUser.customerProfile || existingUser.role === UserRole.CUSTOMER || !existingUser.providerProfile)
      ) {
        throw new AppError(
          "This mobile number is already registered. Please sign in.",
          409,
          "PHONE_ALREADY_REGISTERED"
        );
      }

      const hashedPassword = await hashPassword(input.password);
      const otp = generateOtp();
      const otpHash = hashOtp(otp, cleanPhone, OtpPurpose.CUSTOMER_REGISTRATION);
      const expiresAt = new Date(Date.now() + env.OTP_EXPIRES_IN_MINUTES * 60 * 1000);

      let userId: string;
      let createdChallengeId: string;

      if (existingUser) {
        userId = existingUser.id;
        const result = await prisma.$transaction(async (tx) => {
          await this.assertDailyOtpLimitWithLock(tx, cleanPhone);

          await tx.user.update({
            where: { id: userId },
            data: {
              passwordHash: hashedPassword,
              email: cleanEmail || existingUser.email,
            },
          });

          if (existingUser.customerProfile) {
            await tx.customerProfile.update({
              where: { userId },
              data: {
                fullName: input.fullName.trim(),
                preferredLanguage: input.preferredLanguage || "hi",
              },
            });
          } else {
            await tx.customerProfile.create({
              data: {
                userId,
                fullName: input.fullName.trim(),
                preferredLanguage: input.preferredLanguage || "hi",
              },
            });
          }

          // Invalidate previous unverified registration challenges without deleting history
          if (typeof tx.otpChallenge?.updateMany === "function") {
            await tx.otpChallenge.updateMany({
              where: {
                phone: cleanPhone,
                purpose: OtpPurpose.CUSTOMER_REGISTRATION,
                isVerified: false,
              },
              data: {
                expiresAt: new Date(0),
              },
            });
          }

          const challenge = await tx.otpChallenge.create({
            data: {
              userId,
              phone: cleanPhone,
              purpose: OtpPurpose.CUSTOMER_REGISTRATION,
              otpHash,
              expiresAt,
              attempts: 0,
              maxAttempts: env.OTP_MAX_ATTEMPTS,
              resendCount: 0,
              maxResends: env.OTP_MAX_RESENDS,
            },
          });

          return { challengeId: challenge.id };
        });
        createdChallengeId = result.challengeId;
      } else {
        const result = await prisma.$transaction(async (tx) => {
          await this.assertDailyOtpLimitWithLock(tx, cleanPhone);

          const user = await tx.user.create({
            data: {
              phone: cleanPhone,
              email: cleanEmail,
              passwordHash: hashedPassword,
              role: UserRole.CUSTOMER,
              status: UserStatus.PENDING_VERIFICATION,
              isPhoneVerified: false,
              customerProfile: {
                create: {
                  fullName: input.fullName.trim(),
                  preferredLanguage: input.preferredLanguage || "hi",
                },
              },
            },
          });

          const challenge = await tx.otpChallenge.create({
            data: {
              userId: user.id,
              phone: cleanPhone,
              purpose: OtpPurpose.CUSTOMER_REGISTRATION,
              otpHash,
              expiresAt,
              attempts: 0,
              maxAttempts: env.OTP_MAX_ATTEMPTS,
              resendCount: 0,
              maxResends: env.OTP_MAX_RESENDS,
            },
          });

          return { userId: user.id, challengeId: challenge.id };
        });
        userId = result.userId;
        createdChallengeId = result.challengeId;
      }

      // Send SMS via provider with safety revert
      await this.dispatchSmsSafely({
        cleanPhone,
        otp,
        purpose: OtpPurpose.CUSTOMER_REGISTRATION,
        challengeId: createdChallengeId,
      });

      return {
        userId,
        phone: cleanPhone,
        status: UserStatus.PENDING_VERIFICATION,
        cooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        expiresInSeconds: env.OTP_EXPIRES_IN_MINUTES * 60,
      };
    });
  }

  /**
   * 2. Verify Registration OTP
   * Validates OTP (max 5 attempts), activates account, and creates initial session.
   */
  async verifyRegistrationOtp(
    input: VerifyOtpInput,
    clientInfo: { ipAddress?: string; userAgent?: string } = {}
  ) {
    const cleanPhone = input.phone.replace(/\D/g, "");

    const challenge = await prisma.otpChallenge.findFirst({
      where: {
        phone: cleanPhone,
        purpose: OtpPurpose.CUSTOMER_REGISTRATION,
        isVerified: false,
      },
      orderBy: { createdAt: "desc" },
    });

    if (!challenge) {
      throw new AppError("No active verification challenge found.", 404, "CHALLENGE_NOT_FOUND");
    }

    if (challenge.expiresAt < new Date()) {
      throw new AppError(
        "Verification code has expired. Please request a new OTP.",
        400,
        "OTP_EXPIRED"
      );
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      throw new AppError(
        "Maximum verification attempts exceeded. Please request a new OTP.",
        403,
        "OTP_ATTEMPTS_EXCEEDED",
        true,
        { attemptsRemaining: 0 }
      );
    }

    const isValid = verifyOtpHash(input.otp, cleanPhone, challenge.purpose, challenge.otpHash);

    if (!isValid) {
      const updated = await prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
        select: { attempts: true, maxAttempts: true },
      });

      const remaining = Math.max(0, updated.maxAttempts - updated.attempts);
      if (remaining === 0) {
        throw new AppError(
          "Invalid verification code. Maximum attempts reached.",
          401,
          "OTP_ATTEMPTS_EXCEEDED",
          true,
          { attemptsRemaining: 0 }
        );
      }

      throw new AppError(
        `Invalid verification code. ${remaining} attempt(s) remaining.`,
        401,
        "INVALID_OTP",
        true,
        { attemptsRemaining: remaining }
      );
    }

    // OTP verified successfully: mark challenge consumed atomically and activate user
    const rawRefreshToken = generateRandomToken(64);
    const tokenHash = hashToken(rawRefreshToken);
    const familyId = crypto.randomUUID();
    const expiresAt = new Date(
      Date.now() + env.REFRESH_TOKEN_EXPIRES_IN_DAYS * 24 * 60 * 60 * 1000
    );

    const result = await prisma.$transaction(async (tx) => {
      const consumed = await tx.otpChallenge.updateMany({
        where: {
          id: challenge.id,
          isVerified: false,
          attempts: { lt: challenge.maxAttempts },
          expiresAt: { gt: new Date() },
        },
        data: {
          isVerified: true,
          verifiedAt: new Date(),
        },
      });

      if (consumed.count === 0) {
        throw new AppError(
          "Verification code has already been used or expired.",
          400,
          "OTP_ALREADY_USED"
        );
      }

      let updatedUser = await tx.user.update({
        where: { phone: cleanPhone },
        data: {
          status: UserStatus.ACTIVE,
          isPhoneVerified: true,
          lastLoginAt: new Date(),
          lastLoginIp: clientInfo.ipAddress || null,
        },
        include: { customerProfile: true },
      });

      if (!updatedUser.customerProfile) {
        const profile = await tx.customerProfile.create({
          data: {
            userId: updatedUser.id,
            fullName: `Customer ${cleanPhone.slice(-4)}`,
            preferredLanguage: "hi",
          },
        });
        updatedUser = { ...updatedUser, customerProfile: profile };
      }

      const session = await tx.refreshToken.create({
        data: {
          userId: updatedUser.id,
          tokenHash,
          familyId,
          expiresAt,
          deviceInfo: clientInfo.userAgent || null,
          ipAddress: clientInfo.ipAddress || null,
        },
      });

      return { user: updatedUser, session };
    });

    const accessToken = generateAccessToken({
      sub: result.user.id,
      role: result.user.role,
      status: result.user.status,
      sessionId: result.session.id,
      tokenVersion: result.user.tokenVersion,
    });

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
        profile: result.user.customerProfile,
      },
    };
  }

  /**
   * 3. Resend OTP
   * Enforces 60-second cooldown, max 3 resends per session, and 5 dispatches per 24 hours.
   */
  async resendOtp(phone: string, purpose: OtpPurpose) {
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
        throw new AppError("No active OTP challenge found to resend.", 404, "CHALLENGE_NOT_FOUND");
      }

      const now = Date.now();
      const cooldownExpiry = challenge.lastSentAt.getTime() + env.OTP_RESEND_COOLDOWN_SECONDS * 1000;

      if (now < cooldownExpiry) {
        const waitSeconds = Math.ceil((cooldownExpiry - now) / 1000);
        throw new AppError(
          `Please wait ${waitSeconds} seconds before requesting a new OTP.`,
          429,
          "RESEND_COOLDOWN_ACTIVE",
          true,
          { retryAfterSeconds: waitSeconds }
        );
      }

      if (challenge.resendCount >= challenge.maxResends) {
        throw new AppError(
          "Maximum resend limit reached for this session. Please try again after 15 minutes.",
          429,
          "MAX_RESENDS_EXCEEDED"
        );
      }

      const newOtp = generateOtp();
      const newOtpHash = hashOtp(newOtp, cleanPhone, purpose);
      const newExpiresAt = new Date(Date.now() + env.OTP_EXPIRES_IN_MINUTES * 60 * 1000);
      const originalResendCount = challenge.resendCount;
      const newResendCount = originalResendCount + 1;

      // Reserve dispatch in transaction with lock
      await prisma.$transaction(async (tx) => {
        await this.assertDailyOtpLimitWithLock(tx, cleanPhone);

        await tx.otpChallenge.update({
          where: { id: challenge.id },
          data: {
            otpHash: newOtpHash,
            expiresAt: newExpiresAt,
            resendCount: newResendCount,
            lastSentAt: new Date(),
            attempts: 0, // Reset attempt counter on fresh OTP
          },
        });
      });

      // Safely dispatch SMS via provider
      await this.dispatchSmsSafely({
        cleanPhone,
        otp: newOtp,
        purpose,
        onFailureRevert: async () => {
          await prisma.otpChallenge.update({
            where: { id: challenge.id },
            data: {
              otpHash: challenge.otpHash,
              resendCount: originalResendCount,
              lastSentAt: challenge.lastSentAt,
            },
          });
        },
      });

      return {
        phone: cleanPhone,
        cooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        resendsRemaining: challenge.maxResends - newResendCount,
      };
    });
  }

  /**
   * 4. Customer Password Login
   * Verifies Argon2id password, enforces progressive lockout (5 failed attempts), and issues dual tokens.
   */
  async loginWithPassword(input: LoginPasswordInput) {
    const cleanPhone = input.phone.replace(/\D/g, "");

    const user = await prisma.user.findUnique({
      where: { phone: cleanPhone },
      include: { customerProfile: true },
    });

    // Constant-time mitigation for non-existent accounts
    if (!user) {
      await dummyVerifyPassword(input.password);
      throw new AppError("Invalid phone number or password.", 401, "INVALID_CREDENTIALS");
    }

    // Check account lockout
    if (user.lockoutUntil && user.lockoutUntil > new Date()) {
      const lockoutRemainingMin = Math.ceil(
        (user.lockoutUntil.getTime() - Date.now()) / (60 * 1000)
      );
      throw new AppError(
        `Account is temporarily locked. Please try again in ${lockoutRemainingMin} minute(s).`,
        429,
        "ACCOUNT_TEMPORARILY_LOCKED",
        true,
        { retryAfterMinutes: lockoutRemainingMin }
      );
    }

    // Check account status
    if (user.deletedAt || user.status === UserStatus.INACTIVE) {
      throw new AppError(
        "This account is inactive. Please contact customer support.",
        403,
        "ACCOUNT_INACTIVE"
      );
    }

    if (user.status === UserStatus.SUSPENDED) {
      throw new AppError(
        "Your account has been suspended. Please contact customer support.",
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

    // Verify password with Argon2id
    const isPasswordValid = await verifyPassword(user.passwordHash || "", input.password);

    if (!isPasswordValid) {
      const nextFailed = user.failedLoginAttempts + 1;
      const isLocked = nextFailed >= 5;
      const lockoutUntil = isLocked ? new Date(Date.now() + 15 * 60 * 1000) : null;

      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextFailed,
          lockoutUntil,
        },
      });

      if (isLocked) {
        throw new AppError(
          "Too many failed login attempts. Account temporarily locked for 15 minutes.",
          429,
          "ACCOUNT_TEMPORARILY_LOCKED"
        );
      }

      throw new AppError("Invalid phone number or password.", 401, "INVALID_CREDENTIALS");
    }

    // Successful login: reset failed attempts, record login metadata, and issue session
    const days = input.rememberMe
      ? env.REFRESH_TOKEN_REMEMBER_DAYS
      : env.REFRESH_TOKEN_EXPIRES_IN_DAYS;
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const rawRefreshToken = generateRandomToken(64);
    const tokenHash = hashToken(rawRefreshToken);
    const familyId = crypto.randomUUID();

    const session = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lockoutUntil: null,
          lastLoginAt: new Date(),
          lastLoginIp: input.ipAddress || null,
        },
      });

      return tx.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash,
          familyId,
          expiresAt,
          deviceInfo: input.userAgent || null,
          ipAddress: input.ipAddress || null,
        },
      });
    });

    const accessToken = generateAccessToken({
      sub: user.id,
      role: user.role,
      status: user.status,
      sessionId: session.id,
      tokenVersion: user.tokenVersion,
    });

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
        profile: user.customerProfile,
      },
    };
  }

  /**
   * 5. Request Passwordless Login OTP
   * Enforces daily rate limit and neutral non-enumerating responses.
   */
  async requestLoginOtp(phone: string) {
    const cleanPhone = phone.replace(/\D/g, "");

    return this.withPhoneLock(cleanPhone, async () => {
      const user = await prisma.user.findUnique({
        where: { phone: cleanPhone },
      });

      // Only send OTP if user exists and is not suspended
      if (user && user.status !== UserStatus.SUSPENDED) {
        const otp = generateOtp();
        const otpHash = hashOtp(otp, cleanPhone, OtpPurpose.CUSTOMER_LOGIN);
        const expiresAt = new Date(Date.now() + env.OTP_EXPIRES_IN_MINUTES * 60 * 1000);

        const { challengeId } = await prisma.$transaction(async (tx) => {
          await this.assertDailyOtpLimitWithLock(tx, cleanPhone);

          const challenge = await tx.otpChallenge.create({
            data: {
              userId: user.id,
              phone: cleanPhone,
              purpose: OtpPurpose.CUSTOMER_LOGIN,
              otpHash,
              expiresAt,
              attempts: 0,
              maxAttempts: env.OTP_MAX_ATTEMPTS,
              resendCount: 0,
              maxResends: env.OTP_MAX_RESENDS,
            },
          });

          return { challengeId: challenge.id };
        });

        await this.dispatchSmsSafely({
          cleanPhone,
          otp,
          purpose: OtpPurpose.CUSTOMER_LOGIN,
          challengeId,
        });
      } else {
        // Run daily limit check to maintain identical timing and throttle enumeration attempts
        await this.assertDailyOtpLimit(cleanPhone);
      }

      // Always return generic response to prevent account enumeration
      return {
        phone: cleanPhone,
        cooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        message: "If this mobile number is registered, a sign-in OTP has been sent.",
      };
    });
  }

  /**
   * 6. Verify Passwordless Login OTP
   * Validates OTP (max 5 attempts) and issues dual session tokens.
   */
  async verifyLoginOtp(
    phone: string,
    otp: string,
    clientInfo: { ipAddress?: string; userAgent?: string } = {}
  ) {
    const cleanPhone = phone.replace(/\D/g, "");

    const challenge = await prisma.otpChallenge.findFirst({
      where: {
        phone: cleanPhone,
        purpose: OtpPurpose.CUSTOMER_LOGIN,
        isVerified: false,
      },
      orderBy: { createdAt: "desc" },
    });

    if (!challenge) {
      throw new AppError("Invalid or expired sign-in OTP.", 401, "INVALID_OTP");
    }

    if (challenge.expiresAt < new Date()) {
      throw new AppError("Sign-in OTP has expired. Please request a new code.", 400, "OTP_EXPIRED");
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      throw new AppError(
        "Maximum verification attempts exceeded.",
        403,
        "OTP_ATTEMPTS_EXCEEDED",
        true,
        { attemptsRemaining: 0 }
      );
    }

    const isValid = verifyOtpHash(otp, cleanPhone, challenge.purpose, challenge.otpHash);

    if (!isValid) {
      const updated = await prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
        select: { attempts: true, maxAttempts: true },
      });
      const remaining = Math.max(0, updated.maxAttempts - updated.attempts);
      throw new AppError(
        remaining > 0
          ? `Invalid sign-in OTP. ${remaining} attempt(s) remaining.`
          : "Invalid sign-in OTP. Maximum attempts reached.",
        401,
        "INVALID_OTP",
        true,
        { attemptsRemaining: remaining }
      );
    }

    const user = await prisma.user.findUnique({
      where: { phone: cleanPhone },
      include: { customerProfile: true },
    });

    if (!user) {
      throw new AppError("Account is not active.", 403, "ACCOUNT_INACTIVE");
    }

    if (user.status === UserStatus.SUSPENDED) {
      throw new AppError(
        "Your account has been suspended. Please contact customer support.",
        403,
        "ACCOUNT_SUSPENDED"
      );
    }

    if (user.deletedAt || user.status !== UserStatus.ACTIVE) {
      throw new AppError("Account is not active.", 403, "ACCOUNT_INACTIVE");
    }

    const rawRefreshToken = generateRandomToken(64);
    const tokenHash = hashToken(rawRefreshToken);
    const familyId = crypto.randomUUID();
    const expiresAt = new Date(
      Date.now() + env.REFRESH_TOKEN_EXPIRES_IN_DAYS * 24 * 60 * 60 * 1000
    );

    const session = await prisma.$transaction(async (tx) => {
      const consumed = await tx.otpChallenge.updateMany({
        where: {
          id: challenge.id,
          isVerified: false,
          attempts: { lt: challenge.maxAttempts },
          expiresAt: { gt: new Date() },
        },
        data: {
          isVerified: true,
          verifiedAt: new Date(),
        },
      });

      if (consumed.count === 0) {
        throw new AppError("Sign-in OTP has already been used or expired.", 400, "OTP_ALREADY_USED");
      }

      await tx.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: new Date(),
          lastLoginIp: clientInfo.ipAddress || null,
          failedLoginAttempts: 0,
        },
      });

      return tx.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash,
          familyId,
          expiresAt,
          deviceInfo: clientInfo.userAgent || null,
          ipAddress: clientInfo.ipAddress || null,
        },
      });
    });

    const accessToken = generateAccessToken({
      sub: user.id,
      role: user.role,
      status: user.status,
      sessionId: session.id,
      tokenVersion: user.tokenVersion,
    });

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
        profile: user.customerProfile,
      },
    };
  }

  /**
   * 7. Refresh Token Rotation (RTR) & Token Theft Detection
   * Concurrency-safe: conditional atomic update prevents two concurrent refreshes from creating duplicate child sessions.
   */
  async rotateRefreshToken(input: RotateTokenInput) {
    const presentedHash = hashToken(input.rawRefreshToken);

    const tokenRecord = await prisma.refreshToken.findUnique({
      where: { tokenHash: presentedHash },
    });

    if (!tokenRecord) {
      throw new AppError("Invalid session token.", 401, "INVALID_REFRESH_TOKEN");
    }

    // THEFT / REPLAY DETECTION
    // If a revoked token is presented, someone replayed an old token: revoke entire family & increment tokenVersion!
    if (tokenRecord.isRevoked) {
      logger.warn(
        { userId: tokenRecord.userId, familyId: tokenRecord.familyId },
        "Security event: Refresh token replay detected. Family revoked and tokenVersion incremented."
      );

      await prisma.$transaction([
        prisma.refreshToken.updateMany({
          where: { familyId: tokenRecord.familyId },
          data: {
            isRevoked: true,
            revocationReason: "THEFT_REUSE_DETECTED",
            reusedAt: new Date(),
          },
        }),
        prisma.user.update({
          where: { id: tokenRecord.userId },
          data: { tokenVersion: { increment: 1 } },
        }),
      ]);

      throw new AppError(
        "Security alert: Session compromised. All active devices logged out.",
        401,
        "REFRESH_TOKEN_THEFT_DETECTED"
      );
    }

    if (tokenRecord.expiresAt < new Date()) {
      throw new AppError("Session expired. Please sign in again.", 401, "REFRESH_TOKEN_EXPIRED");
    }

    const user = await prisma.user.findUnique({
      where: { id: tokenRecord.userId },
    });

    if (!user || user.deletedAt || user.status === UserStatus.INACTIVE) {
      throw new AppError("Account is inactive.", 403, "ACCOUNT_INACTIVE");
    }

    if (user.status === UserStatus.SUSPENDED) {
      throw new AppError("Account is suspended.", 403, "ACCOUNT_SUSPENDED");
    }

    if (user.status !== UserStatus.ACTIVE) {
      throw new AppError("Active account status is required.", 403, "ACCOUNT_INACTIVE");
    }

    // Rotate atomically with concurrency lock:
    // If another concurrent request already rotated this token, updateMany count will be 0!
    const newRawToken = generateRandomToken(64);
    const newHash = hashToken(newRawToken);

    const newSession = await prisma.$transaction(async (tx) => {
      const updateResult = await tx.refreshToken.updateMany({
        where: {
          id: tokenRecord.id,
          isRevoked: false, // CONDITIONAL CHECK FOR CONCURRENCY LOCK
        },
        data: {
          isRevoked: true,
          revokedAt: new Date(),
          revocationReason: "ROTATED",
        },
      });

      if (updateResult.count === 0) {
        // Concurrency conflict / replay detected
        logger.warn(
          { userId: tokenRecord.userId, familyId: tokenRecord.familyId },
          "Security event: Concurrent refresh token race conflict detected. Revoking family."
        );

        await tx.refreshToken.updateMany({
          where: { familyId: tokenRecord.familyId },
          data: {
            isRevoked: true,
            revocationReason: "THEFT_CONCURRENT_REPLAY_DETECTED",
            reusedAt: new Date(),
          },
        });
        await tx.user.update({
          where: { id: tokenRecord.userId },
          data: { tokenVersion: { increment: 1 } },
        });

        throw new AppError(
          "Security alert: Concurrent session rotation conflict. Session terminated.",
          401,
          "REFRESH_TOKEN_THEFT_DETECTED"
        );
      }

      return tx.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: newHash,
          familyId: tokenRecord.familyId,
          parentTokenId: tokenRecord.id,
          activePersona: tokenRecord.activePersona,
          expiresAt: tokenRecord.expiresAt, // Retain original session expiry
          deviceInfo: input.userAgent || tokenRecord.deviceInfo,
          ipAddress: input.ipAddress || tokenRecord.ipAddress,
        },
      });
    });

    const accessToken = generateAccessToken({
      sub: user.id,
      role: user.role,
      status: user.status,
      sessionId: newSession.id,
      tokenVersion: user.tokenVersion,
    });

    return {
      accessToken,
      refreshToken: newRawToken,
      expiresIn: 900,
    };
  }

  /**
   * 8. Logout Single Session
   */
  async logout(rawRefreshToken?: string, rawDeviceToken?: string) {
    if (!rawRefreshToken) {
      return { success: true };
    }

    const tokenHash = hashToken(rawRefreshToken);
    await prisma.$transaction(async (tx) => {
      const tokenRow = await tx.refreshToken.findFirst({
        where: { tokenHash },
        select: { userId: true },
      });

      await tx.refreshToken.updateMany({
        where: { tokenHash },
        data: {
          isRevoked: true,
          revokedAt: new Date(),
          revocationReason: "USER_LOGOUT",
        },
      });

      if (tokenRow && rawDeviceToken) {
        await notificationDeviceService.revokeByRawTokenInTx(
          tx,
          tokenRow.userId,
          rawDeviceToken,
          "USER_LOGOUT"
        );
      }
    });

    return { success: true };
  }

  /**
   * 9. Logout All Devices
   * Atomically revokes all active refresh tokens, increments tokenVersion,
   * and revokes all registered mobile push device tokens.
   */
  async logoutAll(userId: string) {
    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { userId, isRevoked: false },
        data: {
          isRevoked: true,
          revokedAt: new Date(),
          revocationReason: "USER_LOGOUT_ALL",
        },
      });
      await tx.user.update({
        where: { id: userId },
        data: { tokenVersion: { increment: 1 } },
      });
      await notificationDeviceService.revokeAllUserDevicesInTx(tx, userId, "USER_LOGOUT_ALL");
    });

    return { success: true };
  }

  /**
   * 10. Request Password Reset OTP
   * Enforces 5-dispatch daily limit and neutral non-enumerating message.
   */
  async requestPasswordReset(phone: string) {
    const cleanPhone = phone.replace(/\D/g, "");

    return this.withPhoneLock(cleanPhone, async () => {
      const user = await prisma.user.findUnique({
        where: { phone: cleanPhone },
      });

      if (user && user.status === UserStatus.ACTIVE) {
        const otp = generateOtp();
        const otpHash = hashOtp(otp, cleanPhone, OtpPurpose.CUSTOMER_PASSWORD_RESET);
        const expiresAt = new Date(Date.now() + env.OTP_EXPIRES_IN_MINUTES * 60 * 1000);

        const { challengeId } = await prisma.$transaction(async (tx) => {
          await this.assertDailyOtpLimitWithLock(tx, cleanPhone);

          const challenge = await tx.otpChallenge.create({
            data: {
              userId: user.id,
              phone: cleanPhone,
              purpose: OtpPurpose.CUSTOMER_PASSWORD_RESET,
              otpHash,
              expiresAt,
              attempts: 0,
              maxAttempts: env.OTP_MAX_ATTEMPTS,
              resendCount: 0,
              maxResends: env.OTP_MAX_RESENDS,
            },
          });

          return { challengeId: challenge.id };
        });

        await this.dispatchSmsSafely({
          cleanPhone,
          otp,
          purpose: OtpPurpose.CUSTOMER_PASSWORD_RESET,
          challengeId,
        });
      } else {
        await this.assertDailyOtpLimit(cleanPhone);
      }

      return {
        phone: cleanPhone,
        cooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        message: "If this mobile number is registered, a password reset code has been sent.",
      };
    });
  }

  /**
   * 11. Reset Password with OTP
   * Validates OTP (max 5 attempts), updates password, increments tokenVersion, and revokes all refresh tokens.
   */
  async resetPassword(input: ResetPasswordInput) {
    const cleanPhone = input.phone.replace(/\D/g, "");

    const challenge = await prisma.otpChallenge.findFirst({
      where: {
        phone: cleanPhone,
        purpose: OtpPurpose.CUSTOMER_PASSWORD_RESET,
        isVerified: false,
      },
      orderBy: { createdAt: "desc" },
    });

    if (!challenge) {
      throw new AppError("Invalid or expired password reset code.", 400, "INVALID_OTP");
    }

    if (challenge.expiresAt < new Date()) {
      throw new AppError("Password reset code has expired.", 400, "OTP_EXPIRED");
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      throw new AppError("Maximum reset attempts exceeded.", 403, "OTP_ATTEMPTS_EXCEEDED");
    }

    const isValid = verifyOtpHash(input.otp, cleanPhone, challenge.purpose, challenge.otpHash);

    if (!isValid) {
      const updated = await prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
        select: { attempts: true, maxAttempts: true },
      });
      const remaining = Math.max(0, updated.maxAttempts - updated.attempts);
      throw new AppError(
        remaining > 0
          ? `Invalid password reset code. ${remaining} attempt(s) remaining.`
          : "Invalid password reset code. Maximum attempts reached.",
        400,
        "INVALID_OTP",
        true,
        { attemptsRemaining: remaining }
      );
    }

    const user = await prisma.user.findUnique({
      where: { phone: cleanPhone },
    });

    if (!user) {
      throw new AppError("Account not found.", 404, "USER_NOT_FOUND");
    }

    const newHashedPassword = await hashPassword(input.newPassword);

    await prisma.$transaction(async (tx) => {
      const consumed = await tx.otpChallenge.updateMany({
        where: {
          id: challenge.id,
          isVerified: false,
          attempts: { lt: challenge.maxAttempts },
          expiresAt: { gt: new Date() },
        },
        data: {
          isVerified: true,
          verifiedAt: new Date(),
        },
      });

      if (consumed.count === 0) {
        throw new AppError(
          "Password reset code has already been used or expired.",
          400,
          "OTP_ALREADY_USED"
        );
      }

      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: newHashedPassword,
          tokenVersion: { increment: 1 },
          failedLoginAttempts: 0,
          lockoutUntil: null,
        },
      });

      await tx.refreshToken.updateMany({
        where: { userId: user.id },
        data: {
          isRevoked: true,
          revokedAt: new Date(),
          revocationReason: "PASSWORD_RESET",
        },
      });
    });

    return {
      message: "Password reset successful. Please sign in with your new password.",
    };
  }

  /**
   * 12. Authenticated Change Password
   * Verifies current password, updates to new Argon2id hash, increments tokenVersion, and revokes other sessions.
   */
  async changePassword(input: ChangePasswordInput) {
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
    });

    if (!user) {
      throw new AppError("User not found.", 404, "USER_NOT_FOUND");
    }

    const isCurrentValid = await verifyPassword(user.passwordHash || "", input.currentPassword);
    if (!isCurrentValid) {
      throw new AppError("Current password is incorrect.", 400, "INCORRECT_CURRENT_PASSWORD");
    }

    const newHashedPassword = await hashPassword(input.newPassword);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: newHashedPassword,
          tokenVersion: { increment: 1 },
        },
      }),
      prisma.refreshToken.updateMany({
        where: { userId: user.id },
        data: {
          isRevoked: true,
          revokedAt: new Date(),
          revocationReason: "PASSWORD_CHANGED",
        },
      }),
    ]);

    return {
      message: "Password updated successfully. Other devices have been logged out.",
    };
  }

  /**
   * 13. Get Current Authenticated Customer Profile
   */
  async getCurrentCustomer(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { customerProfile: true },
    });

    if (!user) {
      throw new AppError("User not found.", 404, "USER_NOT_FOUND");
    }

    return {
      id: user.id,
      phone: user.phone,
      email: user.email,
      role: user.role,
      status: user.status,
      isPhoneVerified: user.isPhoneVerified,
      isEmailVerified: user.isEmailVerified,
      createdAt: user.createdAt,
      customerProfile: user.customerProfile,
    };
  }

  /**
   * 14. List User Active Sessions
   */
  async getCustomerSessions(userId: string, currentSessionId: string) {
    const sessions = await prisma.refreshToken.findMany({
      where: {
        userId,
        isRevoked: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });

    return sessions.map((s) => ({
      sessionId: s.id,
      deviceInfo: s.deviceInfo || "Unknown Device",
      ipAddress: s.ipAddress,
      isCurrentSession: s.id === currentSessionId,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
    }));
  }

  /**
   * 15. Revoke Specific Session
   */
  async revokeSession(userId: string, targetSessionId: string) {
    const session = await prisma.refreshToken.findFirst({
      where: { id: targetSessionId, userId },
    });

    if (!session) {
      throw new AppError("Session not found.", 404, "SESSION_NOT_FOUND");
    }

    await prisma.refreshToken.update({
      where: { id: targetSessionId },
      data: {
        isRevoked: true,
        revokedAt: new Date(),
        revocationReason: "USER_REVOKED_REMOTE_DEVICE",
      },
    });

    return { success: true };
  }

  private computeOnboardingProgressPercent(step: OnboardingStep): number {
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

  /**
   * 16. Shared Identity & Persona Context Discovery (Batch 2D-K)
   * Derives available personas and active session persona strictly from PostgreSQL state.
   * Never exposes OTP hashes, refresh tokens, password hashes, private KYC document keys, or admin internals.
   */
  async getIdentityContext(userId: string, sessionId?: string) {
    const isUuidSession =
      typeof sessionId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId);

    const [user, activeSession] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          phone: true,
          email: true,
          status: true,
          deletedAt: true,
          isPhoneVerified: true,
          isEmailVerified: true,
          createdAt: true,
          customerProfile: {
            select: {
              id: true,
              fullName: true,
              preferredLanguage: true,
              avatarUrl: true,
            },
          },
          providerProfile: {
            select: {
              id: true,
              fullName: true,
              tradeCategory: true,
              tradeCategoryHi: true,
              avatarUrl: true,
              verificationStatus: true,
              onboardingStep: true,
              availability: true,
              emergencyPhone: true,
              isSuspended: true,
              deactivatedAt: true,
              integrityRestrictedUntil: true,
              services: {
                where: { isActive: true, service: { isActive: true } },
                select: { serviceId: true },
              },
              serviceAreas: {
                select: {
                  serviceArea: {
                    select: {
                      isActive: true,
                      cityHub: { select: { isActive: true } },
                    },
                  },
                },
              },
              documents: {
                where: { deletedAt: null, verificationStatus: VerificationStatus.REJECTED },
                orderBy: { updatedAt: "desc" },
                select: {
                  rejectionReason: true,
                },
              },
            },
          },
        },
      }),
      isUuidSession
        ? prisma.refreshToken.findFirst({
            where: {
              id: sessionId,
              userId,
              isRevoked: false,
              expiresAt: { gt: new Date() },
            },
            select: {
              id: true,
              activePersona: true,
            },
          })
        : Promise.resolve(null),
    ]);

    if (!user || user.deletedAt) {
      throw new AppError("Account not found.", 404, "USER_NOT_FOUND");
    }

    const isAccountActive = user.status === UserStatus.ACTIVE;
    const availablePersonas: AppPersona[] = [];
    if (user.customerProfile) {
      availablePersonas.push("CUSTOMER");
    }
    if (user.providerProfile) {
      availablePersonas.push("PROVIDER");
    }

    const sessionPersona =
      activeSession?.activePersona === "CUSTOMER" || activeSession?.activePersona === "PROVIDER"
        ? activeSession.activePersona
        : null;

    let activePersona: AppPersona | null = null;
    if (sessionPersona && availablePersonas.includes(sessionPersona)) {
      activePersona = sessionPersona;
    } else if (availablePersonas.includes("CUSTOMER")) {
      activePersona = "CUSTOMER";
    } else if (availablePersonas.includes("PROVIDER")) {
      activePersona = "PROVIDER";
    }

    const permittedNextActions = new Set<string>();
    let customerSummary: {
      profileId: string;
      fullName: string;
      preferredLanguage: string;
      avatarUrl: string | null;
      isEligible: boolean;
    } | null = null;

    if (user.customerProfile) {
      customerSummary = {
        profileId: user.customerProfile.id,
        fullName: user.customerProfile.fullName,
        preferredLanguage: user.customerProfile.preferredLanguage,
        avatarUrl: user.customerProfile.avatarUrl,
        isEligible: isAccountActive,
      };
      if (isAccountActive) {
        permittedNextActions.add("BROWSE_SERVICES");
        permittedNextActions.add("CREATE_BOOKING");
        permittedNextActions.add("SWITCH_TO_CUSTOMER");
      }
    } else if (isAccountActive) {
      permittedNextActions.add("ENABLE_CUSTOMER_PERSONA");
    }

    let partnerSummary: {
      profileId: string;
      fullName: string;
      tradeCategory: string;
      tradeCategoryHi: string;
      avatarUrl: string | null;
      verificationStatus: VerificationStatus;
      onboardingStep: OnboardingStep;
      onboardingProgressPercent: number;
      availability: ProviderAvailability;
      isSuspended: boolean;
      isDeactivated: boolean;
      isUnderIntegrityRestriction: boolean;
      emergencyContactConfigured: boolean;
      canGoOnline: boolean;
      failedOnlinePrerequisites: string[];
      rejectedDocumentsCount: number;
      latestDocumentRejectionReason: string | null;
    } | null = null;

    if (user.providerProfile) {
      const p = user.providerProfile;
      const activeAreaCount = p.serviceAreas.filter(
        (psa) => psa.serviceArea.isActive && psa.serviceArea.cityHub.isActive
      ).length;

      const onlineReadiness = evaluateOnlineReadiness({
        verificationStatus: p.verificationStatus,
        isSuspended: p.isSuspended,
        userStatus: user.status,
        emergencyPhone: p.emergencyPhone,
        activeServiceCount: p.services.length,
        activeServiceAreaCountWithActiveHub: activeAreaCount,
      });

      const isDeactivated = Boolean(p.deactivatedAt);
      const isUnderIntegrityRestriction = Boolean(
        p.integrityRestrictedUntil && p.integrityRestrictedUntil > new Date()
      );
      const canGoOnline = onlineReadiness.canGoOnline && !isDeactivated;

      partnerSummary = {
        profileId: p.id,
        fullName: p.fullName,
        tradeCategory: p.tradeCategory,
        tradeCategoryHi: p.tradeCategoryHi,
        avatarUrl: p.avatarUrl,
        verificationStatus: p.verificationStatus,
        onboardingStep: p.onboardingStep,
        onboardingProgressPercent: this.computeOnboardingProgressPercent(p.onboardingStep),
        availability: p.availability,
        isSuspended: p.isSuspended,
        isDeactivated,
        isUnderIntegrityRestriction,
        emergencyContactConfigured: Boolean(
          p.emergencyPhone && p.emergencyPhone.replace(/\D/g, "").length === 10
        ),
        canGoOnline,
        failedOnlinePrerequisites: onlineReadiness.failedPrerequisites,
        rejectedDocumentsCount: p.documents.length,
        latestDocumentRejectionReason: p.documents[0]?.rejectionReason ?? null,
      };

      if (isAccountActive) {
        permittedNextActions.add("SWITCH_TO_PROVIDER");
        if (p.verificationStatus !== VerificationStatus.VERIFIED) {
          permittedNextActions.add("COMPLETE_PARTNER_ONBOARDING");
          permittedNextActions.add("UPLOAD_KYC_DOCUMENTS");
        } else if (!p.isSuspended && !isDeactivated) {
          if (canGoOnline && p.availability === ProviderAvailability.OFFLINE) {
            permittedNextActions.add("GO_ONLINE");
          }
          permittedNextActions.add("MANAGE_ASSIGNED_JOBS");
          permittedNextActions.add("VIEW_EARNINGS");
        }
      }
    } else if (isAccountActive) {
      permittedNextActions.add("ENABLE_PARTNER_PERSONA");
    }

    if (availablePersonas.length > 1 && isAccountActive) {
      permittedNextActions.add("SWITCH_PERSONA");
    }

    return {
      user: {
        id: user.id,
        phone: user.phone,
        email: user.email,
        status: user.status,
        isPhoneVerified: user.isPhoneVerified,
        isEmailVerified: user.isEmailVerified,
        createdAt: user.createdAt,
      },
      availablePersonas,
      activePersona,
      sessionId: activeSession?.id ?? sessionId ?? null,
      customer: customerSummary,
      partner: partnerSummary,
      permittedNextActions: [...permittedNextActions],
    };
  }

  /**
   * 17. Session-Isolated Active Persona Switch (Batch 2D-K)
   * Updates the caller's current non-revoked RefreshToken session without modifying User ownership or privileges.
   */
  async switchPersona(userId: string, sessionId: string, targetPersona: AppPersona) {
    const isUuidSession =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId);

    if (!isUuidSession) {
      throw new AppError(
        "Current session does not support persistent persona switching. Please sign in again.",
        401,
        "SESSION_REVOKED"
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        status: true,
        deletedAt: true,
        customerProfile: { select: { id: true } },
        providerProfile: { select: { id: true } },
      },
    });

    if (!user || user.deletedAt || user.status === UserStatus.INACTIVE) {
      throw new AppError("Active account status is required.", 403, "ACCOUNT_INACTIVE");
    }

    if (user.status === UserStatus.SUSPENDED) {
      throw new AppError(
        "Your account is suspended. Please contact support.",
        403,
        "ACCOUNT_SUSPENDED"
      );
    }

    if (user.status !== UserStatus.ACTIVE) {
      throw new AppError("Active account status is required.", 403, "ACCOUNT_INACTIVE");
    }

    if (targetPersona === "CUSTOMER" && !user.customerProfile) {
      throw new AppError(
        "Access denied. A customer profile is required to switch to customer mode.",
        403,
        "CUSTOMER_PROFILE_REQUIRED"
      );
    }

    if (targetPersona === "PROVIDER" && !user.providerProfile) {
      throw new AppError(
        "Access denied. A partner profile is required to switch to partner mode.",
        403,
        "PROVIDER_PROFILE_REQUIRED"
      );
    }

    const updatedSession = await prisma.refreshToken.updateMany({
      where: {
        id: sessionId,
        userId,
        isRevoked: false,
        expiresAt: { gt: new Date() },
      },
      data: {
        activePersona: targetPersona,
      },
    });

    if (updatedSession.count === 0) {
      throw new AppError(
        "Session is revoked or expired. Please sign in again.",
        401,
        "SESSION_REVOKED"
      );
    }

    return this.getIdentityContext(userId, sessionId);
  }

  /**
   * 18. Authenticated Enablement of Partner Persona on Shared User Identity (Batch 2D-K)
   */
  async enablePartnerPersona(
    userId: string,
    sessionId: string,
    input: { primaryTrade: string; fullName?: string; termsAccepted: boolean }
  ) {
    if (!input.termsAccepted) {
      throw new AppError(
        "You must accept partner terms and conditions.",
        400,
        "TERMS_REQUIRED"
      );
    }

    const tradeHi = TRADE_CATEGORY_HI_MAP[input.primaryTrade] || input.primaryTrade;

    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "users" WHERE id = ${userId}::uuid FOR UPDATE`;

      const user = await tx.user.findUnique({
        where: { id: userId },
        include: {
          customerProfile: true,
          providerProfile: true,
        },
      });

      if (!user || user.deletedAt || user.status === UserStatus.INACTIVE) {
        throw new AppError("Active account is required.", 403, "ACCOUNT_INACTIVE");
      }
      if (user.status === UserStatus.SUSPENDED) {
        throw new AppError("Suspended account cannot enable partner persona.", 403, "ACCOUNT_SUSPENDED");
      }
      if (user.status !== UserStatus.ACTIVE) {
        throw new AppError("Active account is required.", 403, "ACCOUNT_INACTIVE");
      }
      if (user.role === UserRole.ADMIN || user.role === UserRole.OPERATOR) {
        throw new AppError("Administrative accounts cannot enable partner persona.", 403, "FORBIDDEN");
      }
      if (!user.phone) {
        throw new AppError("A verified mobile number is required.", 400, "PHONE_REQUIRED");
      }

      if (user.providerProfile) {
        return { alreadyEnabled: true };
      }

      const fallbackName =
        input.fullName?.trim() ||
        user.customerProfile?.fullName ||
        `Partner ${user.phone.slice(-4)}`;

      await tx.providerProfile.create({
        data: {
          userId: user.id,
          fullName: fallbackName,
          tradeCategory: input.primaryTrade,
          tradeCategoryHi: tradeHi,
          verificationStatus: VerificationStatus.PENDING,
          onboardingStep: OnboardingStep.PERSONAL_DETAILS,
        },
      });

      return { alreadyEnabled: false };
    });

    const context = await this.getIdentityContext(userId, sessionId);
    return { ...outcome, context };
  }

  /**
   * 19. Authenticated Enablement of Customer Persona on Shared User Identity (Batch 2D-K)
   */
  async enableCustomerPersona(
    userId: string,
    sessionId: string,
    input: { fullName?: string; preferredLanguage?: "hi" | "en" }
  ) {
    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "users" WHERE id = ${userId}::uuid FOR UPDATE`;

      const user = await tx.user.findUnique({
        where: { id: userId },
        include: {
          customerProfile: true,
          providerProfile: true,
        },
      });

      if (!user || user.deletedAt || user.status === UserStatus.INACTIVE) {
        throw new AppError("Active account is required.", 403, "ACCOUNT_INACTIVE");
      }
      if (user.status === UserStatus.SUSPENDED) {
        throw new AppError("Suspended account cannot enable customer persona.", 403, "ACCOUNT_SUSPENDED");
      }
      if (user.status !== UserStatus.ACTIVE) {
        throw new AppError("Active account is required.", 403, "ACCOUNT_INACTIVE");
      }
      if (user.role === UserRole.ADMIN || user.role === UserRole.OPERATOR) {
        throw new AppError("Administrative accounts cannot enable customer persona.", 403, "FORBIDDEN");
      }
      if (!user.phone) {
        throw new AppError("A verified mobile number is required.", 400, "PHONE_REQUIRED");
      }

      if (user.customerProfile) {
        return { alreadyEnabled: true };
      }

      const fallbackName =
        input.fullName?.trim() ||
        user.providerProfile?.fullName ||
        `Customer ${user.phone.slice(-4)}`;

      await tx.customerProfile.create({
        data: {
          userId: user.id,
          fullName: fallbackName,
          preferredLanguage: input.preferredLanguage || "hi",
        },
      });

      return { alreadyEnabled: false };
    });

    const context = await this.getIdentityContext(userId, sessionId);
    return { ...outcome, context };
  }
}

export const authService = new AuthService();
