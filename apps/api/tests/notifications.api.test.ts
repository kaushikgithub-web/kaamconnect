import request from "supertest";
import { AdminRole, DevicePlatform, NotificationCategory, NotificationChannel, UserRole } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { generateAccessToken, signAdminAccessToken } from "../src/utils/jwt";

const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
const PROVIDER_USER_ID = "22222222-2222-4222-8222-222222222222";
const PROVIDER_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_USER_ID = "44444444-4444-4444-8444-444444444444";
const ADMIN_PROFILE_ID = "55555555-5555-4555-8555-555555555555";

const app = createApp();

describe("Batch 2D-J: Notification API Security, Validation & RBAC Contract Tests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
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
      verificationStatus: "PENDING", // even unverified partner can check KYC notifications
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
        email: "admin@kaam.local",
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
      adminProfile: { role },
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

  it("rejects unauthenticated requests across customer, provider, device, and admin notification endpoints", async () => {
    const r1 = await request(app).get("/api/v1/customers/notifications");
    const r2 = await request(app).get("/api/v1/providers/notifications");
    const r3 = await request(app).get("/api/v1/devices");
    const r4 = await request(app).get("/api/v1/admin/notifications");

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(401);
    expect(r4.status).toBe(401);
  });

  it("enforces strict Zod validation on device registration, preference updates, and UUID params", async () => {
    const token = mockCustomerAuth();

    // Unknown field rejected by .strict()
    const badDevice = await request(app)
      .post("/api/v1/devices/register")
      .set("Authorization", `Bearer ${token}`)
      .send({
        platform: DevicePlatform.ANDROID,
        deviceToken: "ExponentPushToken[valid-device-token-123456]",
        userId: "99999999-9999-4999-8999-999999999999",
      });
    expect(badDevice.status).toBe(400);

    // Malformed notification UUID
    const badUuid = await request(app)
      .patch("/api/v1/customers/notifications/not-a-uuid/read")
      .set("Authorization", `Bearer ${token}`)
      .send({});
    expect(badUuid.status).toBe(400);

    // Reject disabling mandatory SECURITY preference
    const disableSec = await request(app)
      .patch("/api/v1/customers/notification-preferences")
      .set("Authorization", `Bearer ${token}`)
      .send({
        preferences: [
          {
            category: NotificationCategory.SECURITY,
            channel: NotificationChannel.EMAIL,
            enabled: false,
          },
        ],
      });
    expect(disableSec.status).toBe(400);
    expect(disableSec.body.error.code).toBe("MANDATORY_NOTIFICATION_PREFERENCE_LOCKED");
  });

  it("allows unverified/pending providers to access provider notification center and unread counts", async () => {
    const token = mockProviderAuth();
    vi.spyOn(prisma.notification, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.notification, "count").mockResolvedValue(0 as never);

    const res = await request(app)
      .get("/api/v1/providers/notifications")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.unreadCount).toBe(0);
  });

  it("enforces admin RBAC and CSRF protection on delivery retry/replay operations", async () => {
    // SUPPORT_ADMIN has NOTIFICATIONS_READ but NOT NOTIFICATIONS_OPERATIONS_MANAGE
    const supportToken = mockAdminAuth(AdminRole.SUPPORT_ADMIN);

    vi.spyOn(prisma.notificationDelivery, "groupBy").mockResolvedValue([] as never);
    vi.spyOn(prisma.notificationDelivery, "findMany").mockResolvedValue([] as never);

    const summaryOk = await request(app)
      .get("/api/v1/admin/notifications/deliveries/summary")
      .set("Authorization", `Bearer ${supportToken}`);
    expect(summaryOk.status).toBe(200);

    // Missing CSRF token / Origin rejected
    const missingCsrf = await request(app)
      .post("/api/v1/admin/notifications/deliveries/66666666-6666-4666-8666-666666666666/retry")
      .set("Authorization", `Bearer ${supportToken}`)
      .send({ reason: "Retry delivery test" });
    expect(missingCsrf.status).toBe(403);

    // With Origin + CSRF header, SUPPORT_ADMIN still gets 403 FORBIDDEN for NOTIFICATIONS_OPERATIONS_MANAGE
    const forbiddenRetry = await request(app)
      .post("/api/v1/admin/notifications/deliveries/66666666-6666-4666-8666-666666666666/retry")
      .set("Authorization", `Bearer ${supportToken}`)
      .set("Origin", "http://localhost:3000")
      .set("Cookie", ["kc_admin_csrf=csrf-tok-1"])
      .set("x-csrf-token", "csrf-tok-1")
      .send({ reason: "Retry delivery test" });
    expect(forbiddenRetry.status).toBe(403);
    expect(forbiddenRetry.body.error.code).toBe("FORBIDDEN");
  });

  it("rejects includeExpired on customer/provider inboxes while allowing it on authorized admin inbox and capping bulk replay batch size", async () => {
    const custToken = mockCustomerAuth();
    const custExpRes = await request(app)
      .get("/api/v1/customers/notifications?includeExpired=true")
      .set("Authorization", `Bearer ${custToken}`);
    expect(custExpRes.status).toBe(400);

    const provToken = mockProviderAuth();
    const provExpRes = await request(app)
      .get("/api/v1/providers/notifications?includeExpired=true")
      .set("Authorization", `Bearer ${provToken}`);
    expect(provExpRes.status).toBe(400);

    const opsToken = mockAdminAuth(AdminRole.OPERATIONS_ADMIN);
    vi.spyOn(prisma.notification, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.notification, "count").mockResolvedValue(0 as never);
    const adminExpRes = await request(app)
      .get("/api/v1/admin/notifications?includeExpired=true")
      .set("Authorization", `Bearer ${opsToken}`);
    expect(adminExpRes.status).toBe(200);

    const oversizedReplay = await request(app)
      .post("/api/v1/admin/notifications/deliveries/replay-dead-letters")
      .set("Authorization", `Bearer ${opsToken}`)
      .set("Origin", "http://localhost:3000")
      .set("Cookie", ["kc_admin_csrf=csrf-tok-1"])
      .set("x-csrf-token", "csrf-tok-1")
      .send({ limit: 51, reason: "Oversized bulk replay test" });
    expect(oversizedReplay.status).toBe(400);
  });
});

