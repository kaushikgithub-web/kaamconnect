import { describe, it, expect } from "vitest";
import {
  VerificationStatus,
  UserStatus,
  ProviderAvailability,
} from "@prisma/client";
import {
  evaluateDispatchEligibility,
  isProviderEligibleForDispatch,
  evaluateOnlineReadiness,
  DispatchEligibilityContext,
  BookingRequirement,
  OnlineReadinessContext,
} from "../src/services/dispatch-eligibility.service";

describe("Centralized Dispatch Eligibility Engine (Seven Mandatory Conditions)", () => {
  const baseValidProvider: DispatchEligibilityContext = {
    providerId: "01933a00-0000-7000-8000-000000000001",
    verificationStatus: VerificationStatus.VERIFIED,
    isSuspended: false,
    userStatus: UserStatus.ACTIVE,
    availability: ProviderAvailability.ONLINE,
    emergencyPhone: "9876543210",
    approvedServiceIds: ["service-plumbing-leak-01"],
    approvedServiceAreaIds: ["area-gomti-nagar-01"],
  };

  const baseBooking: BookingRequirement = {
    serviceId: "service-plumbing-leak-01",
    serviceAreaId: "area-gomti-nagar-01",
    isCityHubActive: true,
  };

  it("should evaluate as ELIGIBLE when all seven mandatory conditions are satisfied", () => {
    const result = evaluateDispatchEligibility(baseValidProvider, baseBooking);
    expect(result.eligible).toBe(true);
    expect(result.failedConditions).toHaveLength(0);
    expect(isProviderEligibleForDispatch(baseValidProvider, baseBooking)).toBe(true);
  });

  it("Condition 1: should reject provider if verificationStatus is not VERIFIED (e.g. PENDING or UNDER_REVIEW)", () => {
    const unverified = { ...baseValidProvider, verificationStatus: VerificationStatus.UNDER_REVIEW };
    const result = evaluateDispatchEligibility(unverified, baseBooking);
    expect(result.eligible).toBe(false);
    expect(result.failedConditions).toContain("CONDITION_1_NOT_VERIFIED");
  });

  it("Condition 2a: should reject provider if isSuspended is true", () => {
    const suspended = { ...baseValidProvider, isSuspended: true };
    const result = evaluateDispatchEligibility(suspended, baseBooking);
    expect(result.eligible).toBe(false);
    expect(result.failedConditions).toContain("CONDITION_2_NOT_ACTIVE_OR_SUSPENDED");
  });

  it("Condition 2b: should reject provider if userStatus is not ACTIVE (e.g. INACTIVE or SUSPENDED)", () => {
    const inactiveUser = { ...baseValidProvider, userStatus: UserStatus.INACTIVE };
    const result = evaluateDispatchEligibility(inactiveUser, baseBooking);
    expect(result.eligible).toBe(false);
    expect(result.failedConditions).toContain("CONDITION_2_NOT_ACTIVE_OR_SUSPENDED");
  });

  it("Condition 3: should reject provider if availability is not ONLINE (e.g. OFFLINE or BUSY)", () => {
    const offline = { ...baseValidProvider, availability: ProviderAvailability.OFFLINE };
    const result = evaluateDispatchEligibility(offline, baseBooking);
    expect(result.eligible).toBe(false);
    expect(result.failedConditions).toContain("CONDITION_3_NOT_ONLINE");

    const busy = { ...baseValidProvider, availability: ProviderAvailability.BUSY };
    expect(evaluateDispatchEligibility(busy, baseBooking).eligible).toBe(false);
  });

  it("Condition 4: should reject provider if requested service is not in approvedServiceIds", () => {
    const wrongServiceBooking: BookingRequirement = {
      ...baseBooking,
      serviceId: "service-electrical-wiring-02",
    };
    const result = evaluateDispatchEligibility(baseValidProvider, wrongServiceBooking);
    expect(result.eligible).toBe(false);
    expect(result.failedConditions).toContain("CONDITION_4_SERVICE_NOT_MAPPED");
  });

  it("Condition 4b: should reject provider if provider service mapping is inactive", () => {
    // If provider only has active mapping for S1, but S2 was deactivated
    const providerWithDeactivatedService: DispatchEligibilityContext = {
      ...baseValidProvider,
      approvedServiceIds: [], // only active services are included in approvedServiceIds
    };
    const result = evaluateDispatchEligibility(providerWithDeactivatedService, baseBooking);
    expect(result.eligible).toBe(false);
    expect(result.failedConditions).toContain("CONDITION_4_SERVICE_NOT_MAPPED");
  });

  it("Condition 5: should reject provider if booking locality is not in approvedServiceAreaIds", () => {
    const wrongAreaBooking: BookingRequirement = {
      ...baseBooking,
      serviceAreaId: "area-aliganj-02",
    };
    const result = evaluateDispatchEligibility(baseValidProvider, wrongAreaBooking);
    expect(result.eligible).toBe(false);
    expect(result.failedConditions).toContain("CONDITION_5_SERVICE_AREA_NOT_MAPPED");
  });

  it("Condition 6: should reject dispatch if regional CityHub is inactive", () => {
    const inactiveHubBooking: BookingRequirement = {
      ...baseBooking,
      isCityHubActive: false,
    };
    const result = evaluateDispatchEligibility(baseValidProvider, inactiveHubBooking);
    expect(result.eligible).toBe(false);
    expect(result.failedConditions).toContain("CONDITION_6_CITY_HUB_INACTIVE");
  });

  it("Condition 7: should reject provider if emergencyPhone is missing, null, or invalid length", () => {
    const nullEmergency = { ...baseValidProvider, emergencyPhone: null };
    const res1 = evaluateDispatchEligibility(nullEmergency, baseBooking);
    expect(res1.eligible).toBe(false);
    expect(res1.failedConditions).toContain("CONDITION_7_EMERGENCY_CONTACT_MISSING");

    const shortEmergency = { ...baseValidProvider, emergencyPhone: "98111" };
    const res2 = evaluateDispatchEligibility(shortEmergency, baseBooking);
    expect(res2.eligible).toBe(false);
    expect(res2.failedConditions).toContain("CONDITION_7_EMERGENCY_CONTACT_MISSING");
  });

  it("should capture multiple failed conditions simultaneously", () => {
    const multiFail: DispatchEligibilityContext = {
      ...baseValidProvider,
      verificationStatus: VerificationStatus.PENDING,
      availability: ProviderAvailability.OFFLINE,
      emergencyPhone: null,
    };
    const result = evaluateDispatchEligibility(multiFail, baseBooking);
    expect(result.eligible).toBe(false);
    expect(result.failedConditions).toContain("CONDITION_1_NOT_VERIFIED");
    expect(result.failedConditions).toContain("CONDITION_3_NOT_ONLINE");
    expect(result.failedConditions).toContain("CONDITION_7_EMERGENCY_CONTACT_MISSING");
  });
});

describe("Online Readiness Evaluation (Decoupled Prerequisite Evaluation)", () => {
  const baseReadyProvider: OnlineReadinessContext = {
    verificationStatus: VerificationStatus.VERIFIED,
    isSuspended: false,
    userStatus: UserStatus.ACTIVE,
    emergencyPhone: "9876543210",
    activeServiceCount: 2,
    activeServiceAreaCountWithActiveHub: 3,
  };

  it("should pass online readiness when all prerequisites are met", () => {
    const result = evaluateOnlineReadiness(baseReadyProvider);
    expect(result.canGoOnline).toBe(true);
    expect(result.failedPrerequisites).toHaveLength(0);
  });

  it("should fail online readiness if provider is not VERIFIED", () => {
    const result = evaluateOnlineReadiness({
      ...baseReadyProvider,
      verificationStatus: VerificationStatus.UNDER_REVIEW,
    });
    expect(result.canGoOnline).toBe(false);
    expect(result.failedPrerequisites).toContain("PREREQUISITE_1_NOT_VERIFIED");
  });

  it("should fail online readiness if provider is suspended or user inactive", () => {
    const res1 = evaluateOnlineReadiness({ ...baseReadyProvider, isSuspended: true });
    expect(res1.canGoOnline).toBe(false);
    expect(res1.failedPrerequisites).toContain("PREREQUISITE_2_NOT_ACTIVE_OR_SUSPENDED");

    const res2 = evaluateOnlineReadiness({ ...baseReadyProvider, userStatus: UserStatus.SUSPENDED });
    expect(res2.canGoOnline).toBe(false);
    expect(res2.failedPrerequisites).toContain("PREREQUISITE_2_NOT_ACTIVE_OR_SUSPENDED");
  });

  it("should fail online readiness if emergency contact is missing or invalid", () => {
    const res1 = evaluateOnlineReadiness({ ...baseReadyProvider, emergencyPhone: null });
    expect(res1.canGoOnline).toBe(false);
    expect(res1.failedPrerequisites).toContain("PREREQUISITE_3_EMERGENCY_CONTACT_MISSING");

    const res2 = evaluateOnlineReadiness({ ...baseReadyProvider, emergencyPhone: "12345" });
    expect(res2.canGoOnline).toBe(false);
    expect(res2.failedPrerequisites).toContain("PREREQUISITE_3_EMERGENCY_CONTACT_MISSING");
  });

  it("should fail online readiness if provider has 0 active service mappings", () => {
    const res = evaluateOnlineReadiness({ ...baseReadyProvider, activeServiceCount: 0 });
    expect(res.canGoOnline).toBe(false);
    expect(res.failedPrerequisites).toContain("PREREQUISITE_4_NO_ACTIVE_SERVICES");
  });

  it("should fail online readiness if provider has 0 active service areas in active hubs", () => {
    const res = evaluateOnlineReadiness({ ...baseReadyProvider, activeServiceAreaCountWithActiveHub: 0 });
    expect(res.canGoOnline).toBe(false);
    expect(res.failedPrerequisites).toContain("PREREQUISITE_5_NO_ACTIVE_SERVICE_AREAS_OR_HUB");
  });
});
