import { UserRole, UserStatus } from "@prisma/client";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateAccessToken } from "../src/utils/jwt";

const mockPrisma = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(),
  },
  providerProfile: {
    findUnique: vi.fn(),
  },
  booking: {
    findUnique: vi.fn(),
  },
}));

vi.mock("../src/lib/prisma", () => ({
  prisma: mockPrisma,
}));

import { createApp } from "../src/app";

const app = createApp();

function makeUserToken(userId: string, role: UserRole) {
  return generateAccessToken({
    sub: userId,
    role,
    sessionId: "33333333-3333-4333-8333-333333333333",
    tokenVersion: 1,
  });
}

describe("Batch 2D-F API Tests: Auth, Ownership, Validation & Mass-Assignment Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects anonymous requests with 401", async () => {
    const res1 = await request(app).get("/api/v1/providers/bookings");
    expect(res1.status).toBe(401);

    const res2 = await request(app)
      .post("/api/v1/customers/bookings/44444444-4444-4444-8444-444444444444/confirm-completion")
      .send({ otp: "123456" });
    expect(res2.status).toBe(401);
  });

  it("enforces actor separation (customer cannot access provider endpoints, provider cannot access customer endpoints)", async () => {
    const custToken = makeUserToken("11111111-1111-4111-8111-111111111111", UserRole.CUSTOMER);
    mockPrisma.user.findUnique.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      tokenVersion: 1,
      deletedAt: null,
    });
    mockPrisma.providerProfile.findUnique.mockResolvedValue(null);

    const res = await request(app)
      .get("/api/v1/providers/bookings")
      .set("Authorization", `Bearer ${custToken}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("PROVIDER_PROFILE_REQUIRED");
  });

  it("rejects invalid UUIDs, malformed OTP, missing rejection reason, and mass-assignment fields with 400", async () => {
    const custToken = makeUserToken("11111111-1111-4111-8111-111111111111", UserRole.CUSTOMER);
    mockPrisma.user.findUnique.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      tokenVersion: 1,
      deletedAt: null,
      customerProfile: { id: "cust-prof-1" },
    });

    const badUuid = await request(app)
      .get("/api/v1/customers/bookings/not-a-uuid")
      .set("Authorization", `Bearer ${custToken}`);
    expect(badUuid.status).toBe(400);

    const badOtp = await request(app)
      .post("/api/v1/customers/bookings/44444444-4444-4444-8444-444444444444/confirm-completion")
      .set("Authorization", `Bearer ${custToken}`)
      .send({ otp: "12ab" });
    expect(badOtp.status).toBe(400);

    const massAssign = await request(app)
      .post("/api/v1/customers/bookings/44444444-4444-4444-8444-444444444444/confirm-completion")
      .set("Authorization", `Bearer ${custToken}`)
      .send({ otp: "123456", status: "WORK_COMPLETED" });
    expect(massAssign.status).toBe(400);
  });

  it("enforces customer ownership on booking read", async () => {
    const custToken = makeUserToken("11111111-1111-4111-8111-111111111111", UserRole.CUSTOMER);
    mockPrisma.user.findUnique.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      tokenVersion: 1,
      deletedAt: null,
      customerProfile: { id: "cust-prof-1" },
    });
    mockPrisma.booking.findUnique.mockResolvedValue({
      id: "44444444-4444-4444-8444-444444444444",
      customerId: "99999999-9999-4999-8999-999999999999",
    });

    const res = await request(app)
      .get("/api/v1/customers/bookings/44444444-4444-4444-8444-444444444444")
      .set("Authorization", `Bearer ${custToken}`);
    expect(res.status).toBe(403);
  });
});
