import { Request, Response, NextFunction } from "express";
import { VerificationStatus, UserStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { sendError } from "../utils/response";

/**
 * Provider Authentication Guard
 * Ensures the authenticated user holds an existing ProviderProfile.
 * Prevents customer accounts from gaining provider permissions.
 */
export async function requireProvider(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.user) {
    sendError(res, "UNAUTHORIZED", "Authentication is required.", 401);
    return;
  }

  if (req.user.status === UserStatus.SUSPENDED) {
    sendError(
      res,
      "ACCOUNT_SUSPENDED",
      "Your account is currently suspended. Please contact partner support.",
      403
    );
    return;
  }

  if (req.user.status !== UserStatus.ACTIVE) {
    sendError(
      res,
      "ACCOUNT_INACTIVE",
      "Active account status is required for this operation.",
      403
    );
    return;
  }

  try {
    const provider = await prisma.providerProfile.findUnique({
      where: { userId: req.user.id },
    });

    if (!provider) {
      sendError(
        res,
        "PROVIDER_PROFILE_REQUIRED",
        "Access denied. An active provider profile is required to access provider endpoints.",
        403
      );
      return;
    }

    req.provider = provider;
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * IDOR / Ownership Guard
 * Verifies that the authenticated provider owns the target providerId.
 */
export function assertProviderOwnership(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.provider) {
    sendError(
      res,
      "PROVIDER_PROFILE_REQUIRED",
      "Provider profile context is missing.",
      403
    );
    return;
  }

  const targetProviderId = req.params.providerId;
  if (targetProviderId && req.provider.id !== targetProviderId) {
    sendError(
      res,
      "FORBIDDEN",
      "Access to requested provider resource is denied.",
      403
    );
    return;
  }

  next();
}

/**
 * Verified Marketplace Partner Guard
 * Restricts live marketplace operations to verified, active partners.
 */
export function requireVerifiedProvider(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.provider) {
    sendError(
      res,
      "PROVIDER_PROFILE_REQUIRED",
      "Provider profile context is missing.",
      403
    );
    return;
  }

  if (req.provider.isSuspended || req.provider.deactivatedAt || req.user?.status === UserStatus.SUSPENDED) {
    sendError(
      res,
      "ACCOUNT_SUSPENDED",
      "Your provider account is currently suspended or deactivated. Please contact support.",
      403
    );
    return;
  }

  if (req.provider.verificationStatus !== VerificationStatus.VERIFIED) {
    sendError(
      res,
      "PROVIDER_NOT_VERIFIED",
      "This action requires an approved and verified provider account.",
      403
    );
    return;
  }

  next();
}
