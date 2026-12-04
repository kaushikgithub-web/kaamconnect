import { AdminRole, UserStatus } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signAdminAccessToken } from "../src/utils/jwt";

const mockPrisma = vi.hoisted(() => ({
  adminProfile: {
    findUnique: vi.fn(),
  },
  adminSession: {
    findUnique: vi.fn(),
  },
  serviceCategory: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  service: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  cityHub: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  booking: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  providerProfile: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}));

vi.mock("../src/lib/prisma", () => ({
  prisma: mockPrisma,
}));

import { createApp } from "../src/app";

const app = createApp();

function makeAdminToken(role: AdminRole) {
  return signAdminAccessToken({
    sub: "11111111-1111-4111-8111-111111111111",
    adminProfileId: "22222222-2222-4222-8222-222222222222",
    role,
    sessionId: "33333333-3333-4333-8333-333333333333",
    tokenVersion: 1,
    aal: "AAL2",
  });
}

function mockAuthenticatedAdmin(role: AdminRole, userStatus: UserStatus = UserStatus.ACTIVE) {
  mockPrisma.adminProfile.findUnique.mockResolvedValue({
    id: "22222222-2222-4222-8222-222222222222",
    role,
    isTotpEnabled: true,
    fullName: "Test Admin",
    department: "Operations",
    employeeId: "EMP-1",
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      email: "admin@kaamconnect.in",
      status: userStatus,
      tokenVersion: 1,
      deletedAt: null,
    },
  });
  mockPrisma.adminSession.findUnique.mockResolvedValue({
    id: "33333333-3333-4333-8333-333333333333",
    adminProfileId: "22222222-2222-4222-8222-222222222222",
    isRevoked: false,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
}

describe("Batch 2D-E API Tests: Auth, RBAC, Validation & Mass-Assignment Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthenticated requests with 401 and deactivated admins with 403", async () => {
    const res1 = await request(app).get("/api/v1/admin/bookings");
    expect(res1.status).toBe(401);

    mockAuthenticatedAdmin(AdminRole.OPERATIONS_ADMIN, UserStatus.INACTIVE);
    const token = makeAdminToken(AdminRole.OPERATIONS_ADMIN);
    const res2 = await request(app)
      .get("/api/v1/admin/bookings")
      .set("Authorization", `Bearer ${token}`);
    expect(res2.status).toBe(403);
    expect(res2.body.error.code).toBe("ACCOUNT_INACTIVE");
  });

  it("enforces least-privilege RBAC across roles (403 on unauthorized mutations)", async () => {
    mockAuthenticatedAdmin(AdminRole.SUPPORT_ADMIN);
    const supportToken = makeAdminToken(AdminRole.SUPPORT_ADMIN);

    const catCreate = await request(app)
      .post("/api/v1/admin/service-categories")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ slug: "plumbing" });
    expect(catCreate.status).toBe(403);

    const assign = await request(app)
      .post("/api/v1/admin/bookings/44444444-4444-4444-8444-444444444444/assign-provider")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ providerId: "55555555-5555-4555-8555-555555555555" });
    expect(assign.status).toBe(403);

    mockAuthenticatedAdmin(AdminRole.FINANCE_ADMIN);
    const financeToken = makeAdminToken(AdminRole.FINANCE_ADMIN);
    const hubCreate = await request(app)
      .post("/api/v1/admin/city-hubs")
      .set("Authorization", `Bearer ${financeToken}`)
      .send({ slug: "kanpur", nameEn: "Kanpur", nameHi: "कानपुर" });
    expect(hubCreate.status).toBe(403);
  });

  it("rejects invalid UUIDs, invalid pagination, HTML injection, and mass-assignment fields with 400", async () => {
    mockAuthenticatedAdmin(AdminRole.OPERATIONS_ADMIN);
    const opsToken = makeAdminToken(AdminRole.OPERATIONS_ADMIN);

    const badUuid = await request(app)
      .get("/api/v1/admin/bookings/not-a-uuid")
      .set("Authorization", `Bearer ${opsToken}`);
    expect(badUuid.status).toBe(400);

    const badPage = await request(app)
      .get("/api/v1/admin/providers?page=0&limit=500")
      .set("Authorization", `Bearer ${opsToken}`);
    expect(badPage.status).toBe(400);

    const htmlPayload = await request(app)
      .post("/api/v1/admin/service-categories")
      .set("Authorization", `Bearer ${opsToken}`)
      .send({
        slug: "plumbing",
        nameEn: "<script>alert(1)</script>",
        nameHi: "प्लम्बिंग",
        iconName: "wrench",
        descriptionEn: "Valid description text",
        descriptionHi: "मान्य विवरण",
        imageUrl: "https://cdn.kaamconnect.in/cat.png",
      });
    expect(htmlPayload.status).toBe(400);

    const massAssign = await request(app)
      .post("/api/v1/admin/services")
      .set("Authorization", `Bearer ${opsToken}`)
      .send({
        categoryId: "44444444-4444-4444-8444-444444444444",
        slug: "tap-repair",
        nameEn: "Tap Repair",
        nameHi: "नल मरम्मत",
        descriptionEn: "Tap repair service",
        price: 299,
        customCommissionRatePercent: 50,
      });
    expect(massAssign.status).toBe(400);
  });

  it("returns 404 for missing records", async () => {
    mockAuthenticatedAdmin(AdminRole.OPERATIONS_ADMIN);
    const opsToken = makeAdminToken(AdminRole.OPERATIONS_ADMIN);

    mockPrisma.booking.findUnique.mockResolvedValue(null);
    const res = await request(app)
      .get("/api/v1/admin/bookings/44444444-4444-4444-8444-444444444444")
      .set("Authorization", `Bearer ${opsToken}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("BOOKING_NOT_FOUND");
  });
});
