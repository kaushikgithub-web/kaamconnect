import {
  VerificationStatus,
  UserStatus,
  ProviderAvailability,
} from "@prisma/client";
import { prisma } from "../lib/prisma";

export interface DispatchEligibilityContext {
  providerId: string;
  verificationStatus: VerificationStatus;
  isSuspended: boolean;
  deactivatedAt?: Date | null;
  integrityRestrictedUntil?: Date | null;
  userStatus: UserStatus;
  availability: ProviderAvailability;
  emergencyPhone: string | null;
  approvedServiceIds: string[];
  approvedServiceAreaIds: string[];
}

export interface BookingRequirement {
  serviceId: string;
  serviceAreaId: string;
  isCityHubActive: boolean;
}

export interface EligibilityEvaluationResult {
  eligible: boolean;
  failedConditions: string[];
}

export interface OnlineReadinessContext {
  verificationStatus: VerificationStatus;
  isSuspended: boolean;
  userStatus: UserStatus;
  emergencyPhone: string | null;
  activeServiceCount: number;
  activeServiceAreaCountWithActiveHub: number;
}

export interface OnlineReadinessResult {
  canGoOnline: boolean;
  failedPrerequisites: string[];
}

/**
 * Evaluates all prerequisites required before a provider can switch availability to ONLINE.
 * Decoupled from current availability to eliminate circular dependency.
 */
export function evaluateOnlineReadiness(
  context: OnlineReadinessContext
): OnlineReadinessResult {
  const failedPrerequisites: string[] = [];

  // Prerequisite 1: Verification status must be VERIFIED
  if (context.verificationStatus !== VerificationStatus.VERIFIED) {
    failedPrerequisites.push("PREREQUISITE_1_NOT_VERIFIED");
  }

  // Prerequisite 2: Not suspended and User status must be ACTIVE
  if (context.isSuspended || context.userStatus !== UserStatus.ACTIVE) {
    failedPrerequisites.push("PREREQUISITE_2_NOT_ACTIVE_OR_SUSPENDED");
  }

  // Prerequisite 3: Emergency contact must be present and valid 10 digits
  const cleanEmergency = context.emergencyPhone?.replace(/\D/g, "");
  if (!cleanEmergency || cleanEmergency.length !== 10) {
    failedPrerequisites.push("PREREQUISITE_3_EMERGENCY_CONTACT_MISSING");
  }

  // Prerequisite 4: At least one active trade service mapping
  if (context.activeServiceCount <= 0) {
    failedPrerequisites.push("PREREQUISITE_4_NO_ACTIVE_SERVICES");
  }

  // Prerequisite 5: At least one active service area in an active CityHub
  if (context.activeServiceAreaCountWithActiveHub <= 0) {
    failedPrerequisites.push("PREREQUISITE_5_NO_ACTIVE_SERVICE_AREAS_OR_HUB");
  }

  return {
    canGoOnline: failedPrerequisites.length === 0,
    failedPrerequisites,
  };
}

/**
 * Pure evaluation predicate for Centralized Dispatch Eligibility.
 * Evaluates all seven mandatory invariants without side effects.
 */
export function isProviderEligibleForDispatch(
  provider: DispatchEligibilityContext,
  booking: BookingRequirement
): boolean {
  return evaluateDispatchEligibility(provider, booking).eligible;
}

/**
 * Granular evaluation of all seven dispatch eligibility conditions.
 * Returns boolean and an array of specific failed condition reasons.
 */
export function evaluateDispatchEligibility(
  provider: DispatchEligibilityContext,
  booking: BookingRequirement
): EligibilityEvaluationResult {
  const failedConditions: string[] = [];

  // Condition 1: Verification status must be VERIFIED
  if (provider.verificationStatus !== VerificationStatus.VERIFIED) {
    failedConditions.push("CONDITION_1_NOT_VERIFIED");
  }

    // Condition 2: Not suspended, not deactivated, and User status must be ACTIVE
    if (
      provider.isSuspended ||
      Boolean(provider.deactivatedAt) ||
      provider.userStatus !== UserStatus.ACTIVE
    ) {
      failedConditions.push("CONDITION_2_NOT_ACTIVE_OR_SUSPENDED");
    }

    // Condition 3: Real-time availability must be ONLINE
    if (provider.availability !== ProviderAvailability.ONLINE) {
      failedConditions.push("CONDITION_3_NOT_ONLINE");
    }

    // Condition 4: Active service mapping required for requested service
    if (!provider.approvedServiceIds.includes(booking.serviceId)) {
      failedConditions.push("CONDITION_4_SERVICE_NOT_MAPPED");
    }

    // Condition 5: Active service area mapping required for booking area
    if (!provider.approvedServiceAreaIds.includes(booking.serviceAreaId)) {
      failedConditions.push("CONDITION_5_SERVICE_AREA_NOT_MAPPED");
    }

    // Condition 6: Regional CityHub must be active (operational in Lucknow)
    if (!booking.isCityHubActive) {
      failedConditions.push("CONDITION_6_CITY_HUB_INACTIVE");
    }

    // Condition 7: Required emergency contact must be present and valid
    const cleanEmergency = provider.emergencyPhone?.replace(/\D/g, "");
    if (!cleanEmergency || cleanEmergency.length !== 10) {
      failedConditions.push("CONDITION_7_EMERGENCY_CONTACT_MISSING");
    }

    // Condition 8: No active marketplace integrity dispatch restriction
    if (
      provider.integrityRestrictedUntil &&
      provider.integrityRestrictedUntil.getTime() > Date.now()
    ) {
      failedConditions.push("CONDITION_8_INTEGRITY_RESTRICTED");
    }

    return {
      eligible: failedConditions.length === 0,
      failedConditions,
    };
  }

  export class DispatchEligibilityService {
    /**
     * Queries PostgreSQL using atomic SQL embedding all seven mandatory constraints.
     * Returns matching eligible providers for a specific booking.
     */
    async findEligibleProvidersForBooking(bookingId: string) {
      const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        include: {
          cityHub: true,
          serviceArea: true,
        },
      });

      if (!booking || !booking.serviceAreaId) {
        return [];
      }

      // Condition 6: Hub check
      if (!booking.cityHub || !booking.cityHub.isActive) {
        return [];
      }

      // Service Area check
      if (!booking.serviceArea || !booking.serviceArea.isActive) {
        return [];
      }

      // Query eligible providers enforcing conditions 1, 2, 3, 4, 5, 7 in SQL
      const eligibleProfiles = await prisma.providerProfile.findMany({
        where: {
          verificationStatus: VerificationStatus.VERIFIED,
          isSuspended: false,
          deactivatedAt: null,
          OR: [
            { integrityRestrictedUntil: null },
            { integrityRestrictedUntil: { lte: new Date() } },
          ],
          availability: ProviderAvailability.ONLINE,
          emergencyPhone: { not: null },
          user: {
            status: UserStatus.ACTIVE,
            deletedAt: null,
          },
          services: {
            some: {
              serviceId: booking.serviceId,
              isActive: true,
            },
          },
          serviceAreas: {
            some: {
              serviceAreaId: booking.serviceAreaId,
              serviceArea: {
                isActive: true,
                cityHub: {
                  isActive: true,
                },
              },
            },
          },
        },
        select: {
          id: true,
          userId: true,
          fullName: true,
          tradeCategory: true,
          rating: true,
          workRadiusKm: true,
          emergencyPhone: true,
        },
      });

      // Double-check Condition 7 format
      return eligibleProfiles.filter((p) => {
        const cleanPhone = p.emergencyPhone?.replace(/\D/g, "");
        return cleanPhone && cleanPhone.length === 10;
      });
    }

    /**
     * Evaluates dispatch eligibility for a specific provider against optional booking requirements.
     */
    async checkProviderEligibility(
      providerId: string,
      bookingRequirement?: {
        bookingId?: string;
        serviceId?: string;
        serviceAreaId?: string;
      }
    ) {
      const provider = await prisma.providerProfile.findUnique({
        where: { id: providerId },
        include: {
          user: { select: { status: true } },
          services: { where: { isActive: true }, select: { serviceId: true } },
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
        return { eligible: false, reasons: ["PROVIDER_NOT_FOUND"] };
      }

      let targetServiceId = bookingRequirement?.serviceId;
      let targetServiceAreaId = bookingRequirement?.serviceAreaId;
      let isCityHubActive = true;

      if (bookingRequirement?.bookingId) {
        const booking = await prisma.booking.findUnique({
          where: { id: bookingRequirement.bookingId },
          include: { cityHub: true, serviceArea: true },
        });
        if (booking) {
          targetServiceId = booking.serviceId;
          targetServiceAreaId = booking.serviceAreaId || undefined;
          isCityHubActive = Boolean(booking.cityHub?.isActive && booking.serviceArea?.isActive);
        }
      } else if (targetServiceAreaId) {
        const area = await prisma.serviceArea.findUnique({
          where: { id: targetServiceAreaId },
          include: { cityHub: true },
        });
        isCityHubActive = Boolean(area?.isActive && area.cityHub?.isActive);
      } else {
        // If no specific serviceAreaId was requested, find first active area in active hub
        const activeArea = provider.serviceAreas.find(
          (psa) => psa.serviceArea.isActive && psa.serviceArea.cityHub.isActive
        );
        if (activeArea) {
          targetServiceAreaId = activeArea.serviceAreaId;
          isCityHubActive = true;
        } else {
          isCityHubActive = false;
        }
      }

      if (!targetServiceId) {
        targetServiceId = provider.services[0]?.serviceId || "";
      }
      if (!targetServiceAreaId) {
        targetServiceAreaId = provider.serviceAreas[0]?.serviceAreaId || "";
      }

      const approvedServiceAreaIds = provider.serviceAreas
        .filter((psa) => psa.serviceArea.isActive && psa.serviceArea.cityHub.isActive)
        .map((psa) => psa.serviceAreaId);

      const context: DispatchEligibilityContext = {
        providerId: provider.id,
        verificationStatus: provider.verificationStatus,
        isSuspended: provider.isSuspended,
        deactivatedAt: provider.deactivatedAt,
        integrityRestrictedUntil: provider.integrityRestrictedUntil,
        userStatus: provider.user.status,
        availability: provider.availability,
        emergencyPhone: provider.emergencyPhone,
        approvedServiceIds: provider.services.map((s) => s.serviceId),
        approvedServiceAreaIds,
      };

      const evaluation = evaluateDispatchEligibility(context, {
        serviceId: targetServiceId,
        serviceAreaId: targetServiceAreaId,
        isCityHubActive,
      });

      return {
        eligible: evaluation.eligible,
        failedConditions: evaluation.failedConditions,
        context: {
          verificationStatus: provider.verificationStatus,
          availability: provider.availability,
          isSuspended: provider.isSuspended,
          hasEmergencyContact: Boolean(context.emergencyPhone && context.emergencyPhone.length >= 10),
        },
      };
    }
  }

  export const dispatchEligibilityService = new DispatchEligibilityService();
