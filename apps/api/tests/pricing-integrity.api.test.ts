import request from "supertest";
import { AdminRole, UserRole } from "@prisma/client";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { generateAccessToken, signAdminAccessToken } from "../src/utils/jwt";

const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
const PROVIDER_USER_ID = "22222222-2222-4222-8222-222222222222";
const PROVIDER_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_USER_ID = "44444444-4444-4444-8444-444444444444";
const ADMIN_PROFILE_ID = "55555555-5555-4555-8555-555555555555";
const SERVICE_ID = "66666666-6666-4666-8666-666666666666";
const ADDRESS_ID = "77777777-7777-4777-8777-777777777777";
const BOOKING_ID = "88888888-8888-4888-8888-888888888888";
const QUOTATION_ID = "99999999-9999-4999-8999-999999999999";
const CASE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const app = createApp();

describe("Batch 2D-I API Security, Validation & Auth Boundaries", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  function mockCustomerAuth() {
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      id: CUSTOMER_ID,
      role: UserRole.CUSTOMER,
      status: "ACTIVE",
      tokenVersion: 1,
      deletedAt: null,
      customerProfile: { id: "cp-1", userId: CUSTOMER_ID },
    } as never);
    return generateAccessToken({
      sub: CUSTOMER_ID,
      role: UserRole.CUSTOMER,
      status: "ACTIVE",
      sessionId: "sess-c1",
      tokenVersion: 1,
    });
  }

  function mockProviderAuth() {
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
      id: PROVIDER_USER_ID,
      role: UserRole.PROVIDER,
      status: "ACTIVE",
      tokenVersion: 1,
      deletedAt: null,
    } as never);
    vi.spyOn(prisma.providerProfile, "findUnique").mockResolvedValue({
      id: PROVIDER_ID,
      userId: PROVIDER_USER_ID,
      verificationStatus: "VERIFIED",
      isSuspended: false,
      deactivatedAt: null,
    } as never);
    return generateAccessToken({
      sub: PROVIDER_USER_ID,
      role: UserRole.PROVIDER,
      status: "ACTIVE",
      sessionId: "sess-p1",
      tokenVersion: 1,
    });
  }

  function mockAdminAuth(role: AdminRole) {
    vi.spyOn(prisma.adminProfile, "findUnique").mockResolvedValue({
      id: ADMIN_PROFILE_ID,
      userId: ADMIN_USER_ID,
      role,
      isTotpEnabled: true,
      user: {
        id: ADMIN_USER_ID,
        email: "adm@kaam.local",
        status: "ACTIVE",
        tokenVersion: 1,
        deletedAt: null,
      },
    } as never);
    vi.spyOn(prisma.adminSession, "findUnique").mockResolvedValue({
      id: "asess-1",
      adminProfileId: ADMIN_PROFILE_ID,
      isRevoked: false,
      expiresAt: new Date(Date.now() + 3600_000),
    } as never);
    return signAdminAccessToken({
      sub: ADMIN_USER_ID,
      adminProfileId: ADMIN_PROFILE_ID,
      role,
      sessionId: "asess-1",
      tokenVersion: 1,
      aal: "AAL2",
    });
  }

  it("rejects unauthenticated requests across customer, provider, and admin Batch 2D-I endpoints", async () => {
    const r1 = await request(app).post("/api/v1/customers/bookings").send({});
    expect(r1.status).toBe(401);

    const r2 = await request(app)
      .post(`/api/v1/providers/bookings/${BOOKING_ID}/quotations`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(r2.status).toBe(401);

    const r3 = await request(app).get("/api/v1/admin/integrity-cases");
    expect(r3.status).toBe(401);
  });

  it("blocks mass assignment of client-supplied prices or commission rates on booking creation", async () => {
    const token = mockCustomerAuth();
    const res = await request(app)
      .post("/api/v1/customers/bookings")
      .set("Authorization", `Bearer ${token}`)
      .send({
        serviceId: SERVICE_ID,
        addressId: ADDRESS_ID,
        scheduledDate: "2026-12-10",
        scheduledTimeSlot: "10:00 AM - 12:00 PM",
        baseAmount: 1,
        totalAmountPaise: 100,
        commissionRateBpsSnapshot: 0,
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("blocks provider from submitting arbitrary totals outside server line-item computation", async () => {
    const token = mockProviderAuth();
    const res = await request(app)
      .post(`/api/v1/providers/bookings/${BOOKING_ID}/quotations`)
      .set("Authorization", `Bearer ${token}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        quotationScope: "PRIMARY",
        totalAmountPaise: 500,
        items: [
          {
            itemType: "LABOUR",
            itemDescription: "Pump repair",
            quantity: 1,
            unit: "job",
            unitPricePaise: 50000,
          },
        ],
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("enforces exact version/total/currency validation on customer quotation approval", async () => {
    const token = mockCustomerAuth();
    const res = await request(app)
      .post(`/api/v1/customers/bookings/${BOOKING_ID}/quotations/${QUOTATION_ID}/approve`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        expectedVersion: 0,
        expectedTotalPaise: -100,
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("prevents SUPPORT_ADMIN from enforcing integrity decisions and OPS_ADMIN from deciding appeals", async () => {
    const supportToken = mockAdminAuth(AdminRole.SUPPORT_ADMIN);
    const enforceAttempt = await request(app)
      .post(`/api/v1/admin/integrity-cases/${CASE_ID}/decide`)
      .set("Authorization", `Bearer ${supportToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        outcome: "WARNING",
        decisionReason: "Attempted unauthorized enforcement by support admin.",
      });
    expect(enforceAttempt.status).toBe(403);

    const opsToken = mockAdminAuth(AdminRole.OPERATIONS_ADMIN);
    const appealAttempt = await request(app)
      .post(`/api/v1/admin/integrity-cases/${CASE_ID}/appeal-decide`)
      .set("Authorization", `Bearer ${opsToken}`)
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        appealStatus: "UPHELD",
        appealDecisionReason: "Attempted unauthorized appeal review.",
      });
    expect(appealAttempt.status).toBe(403);
  });
});
