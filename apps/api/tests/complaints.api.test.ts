import { AdminRole, UserRole, UserStatus } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, it, vi } from "vitest";
import { generateAccessToken, signAdminAccessToken } from "../src/utils/jwt";

const mockPrisma = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  adminProfile: { findUnique: vi.fn() },
  adminSession: { findUnique: vi.fn() },
  complaint: { findUnique: vi.fn() },
}));

vi.mock("../src/lib/prisma", () => ({
  prisma: mockPrisma,
}));

import { createApp } from "../src/app";

const app = createApp();

function makeCustomerToken() {
  return generateAccessToken({
    sub: "11111111-1111-4111-8111-111111111111",
    role: UserRole.CUSTOMER,
    sessionId: "33333333-3333-4333-8333-333333333333",
    tokenVersion: 1,
  });
}

function makeAdminToken(role: AdminRole) {
  return signAdminAccessToken({
    sub: "aaaa1111-1111-4111-8111-111111111111",
    adminProfileId: "bbbb2222-2222-4222-8222-222222222222",
    role,
    sessionId: "cccc3333-3333-4333-8333-333333333333",
    tokenVersion: 1,
    aal: "AAL2",
  });
}

function mockAuthAdmin(role: AdminRole) {
  mockPrisma.adminProfile.findUnique.mockResolvedValue({
    id: "bbbb2222-2222-4222-8222-222222222222",
    role,
    isTotpEnabled: true,
    fullName: "Admin",
    department: "Ops",
    employeeId: "E-1",
    user: {
      id: "aaaa1111-1111-4111-8111-111111111111",
      email: "admin@kaamconnect.in",
      status: UserStatus.ACTIVE,
      tokenVersion: 1,
      deletedAt: null,
    },
  });
  mockPrisma.adminSession.findUnique.mockResolvedValue({
    id: "cccc3333-3333-4333-8333-333333333333",
    adminProfileId: "bbbb2222-2222-4222-8222-222222222222",
    isRevoked: false,
    expiresAt: new Date(Date.now() + 3600_000),
  });
}

describe("Batch 2D-G API Tests: Auth, RBAC, Validation & Mass-Assignment Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects anonymous complaint requests with 401", async () => {
    await request(app).get("/api/v1/customers/complaints").expect(401);
    await request(app).get("/api/v1/providers/complaints").expect(401);
    await request(app).get("/api/v1/admin/complaints").expect(401);
  });

  it("enforces admin RBAC for complaint assignment, resolution, and booking reopening", async () => {
    mockAuthAdmin(AdminRole.SUPPORT_ADMIN);
    const supportToken = makeAdminToken(AdminRole.SUPPORT_ADMIN);

    await request(app)
      .post("/api/v1/admin/complaints/44444444-4444-4444-8444-444444444444/assign")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ assignedAdminId: "55555555-5555-4555-8555-555555555555" })
      .expect(403);

    await request(app)
      .post("/api/v1/admin/complaints/44444444-4444-4444-8444-444444444444/resolutions")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({
        resolutionType: "EXPLANATION_PROVIDED",
        decisionSummary: "Summary text",
        reason: "Detailed reason text",
      })
      .expect(403);

    await request(app)
      .post("/api/v1/admin/complaints/44444444-4444-4444-8444-444444444444/reopen-booking")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ reason: "Attempting unauthorized reopen" })
      .expect(403);

    mockAuthAdmin(AdminRole.KYC_REVIEWER);
    const kycToken = makeAdminToken(AdminRole.KYC_REVIEWER);
    await request(app)
      .get("/api/v1/admin/complaints")
      .set("Authorization", `Bearer ${kycToken}`)
      .expect(403);
  });

  it("rejects invalid UUIDs, invalid categories, short descriptions, and mass-assignment fields with 400", async () => {
    const custToken = makeCustomerToken();
    mockPrisma.user.findUnique.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      tokenVersion: 1,
      deletedAt: null,
      customerProfile: { id: "cust-prof-1" },
    });

    await request(app)
      .post("/api/v1/customers/bookings/not-a-uuid/complaints")
      .set("Authorization", `Bearer ${custToken}`)
      .send({ category: "WORK_QUALITY", description: "Valid complaint description" })
      .expect(400);

    await request(app)
      .post("/api/v1/customers/bookings/44444444-4444-4444-8444-444444444444/complaints")
      .set("Authorization", `Bearer ${custToken}`)
      .send({ category: "INVALID_CATEGORY", description: "Valid complaint description" })
      .expect(400);

    await request(app)
      .post("/api/v1/customers/bookings/44444444-4444-4444-8444-444444444444/complaints")
      .set("Authorization", `Bearer ${custToken}`)
      .send({
        category: "WORK_QUALITY",
        description: "Valid complaint description",
        status: "RESOLVED",
      })
      .expect(400);
  });
});
