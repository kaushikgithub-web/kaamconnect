import crypto from "crypto";
import { NotificationChannel } from "@prisma/client";
import { env } from "../../../config/env";
import { logger } from "../../../config/logger";
import {
  NotificationAdapterSuccess,
  NotificationChannelAdapter,
  NotificationDeliveryAdapterError,
  NotificationDeliveryRequest,
} from "./notification-adapter.interface";

export interface MockDeliveryRecord {
  deliveryId: string;
  notificationId: string;
  recipientUserId: string;
  channel: NotificationChannel;
  provider: string;
  idempotencyKey: string;
  externalMessageId: string;
  simulatedMock: true;
  titleOrSubject: string;
  bodyPreview: string;
  deliveredAt: Date;
}

export type MockFaultMode =
  | "SUCCESS"
  | "TRANSIENT_FAILURE"
  | "PERMANENT_FAILURE"
  | "TIMEOUT_UNCERTAIN";

interface MockFaultRule {
  mode: MockFaultMode;
  remainingFailures?: number;
  code?: string;
  message?: string;
}

const mockDeliveredRecords: MockDeliveryRecord[] = [];
const mockFaultRules = new Map<string, MockFaultRule>();

function assertMockAllowedInEnvironment(providerName: string, channel: NotificationChannel): void {
  if (env.NODE_ENV === "production") {
    throw new NotificationDeliveryAdapterError(
      "MOCK_ADAPTER_FORBIDDEN_IN_PRODUCTION",
      `Mock notification adapter (${providerName}) is strictly forbidden for ${channel} in NODE_ENV=production.`,
      false,
      false
    );
  }
}

/**
 * Configures simulated delivery failures strictly in NODE_ENV === "test"
 * for verifying retry, dead-letter, lease fencing, and permanent failure paths.
 */
export function setMockAdapterFaultRule(
  key: string, // `${channel}` or `${channel}:${deliveryId}`
  rule: MockFaultRule
): void {
  if (env.NODE_ENV !== "test") {
    throw new Error("Mock fault injection is strictly allowed only in NODE_ENV=test");
  }
  mockFaultRules.set(key, { ...rule });
}

export function clearMockAdaptersState(): void {
  mockDeliveredRecords.length = 0;
  mockFaultRules.clear();
}

export function getMockDeliveredRecords(channel?: NotificationChannel): MockDeliveryRecord[] {
  if (!channel) {
    return [...mockDeliveredRecords];
  }
  return mockDeliveredRecords.filter((r) => r.channel === channel);
}

function consumeFaultRule(request: NotificationDeliveryRequest): MockFaultMode {
  if (env.NODE_ENV !== "test") {
    return "SUCCESS";
  }
  const keySpecific = `${request.channel}:${request.deliveryId}`;
  const keyChannel = `${request.channel}`;
  const ruleKey = mockFaultRules.has(keySpecific)
    ? keySpecific
    : mockFaultRules.has(keyChannel)
      ? keyChannel
      : null;

  if (!ruleKey) {
    return "SUCCESS";
  }
  const rule = mockFaultRules.get(ruleKey)!;
  if (typeof rule.remainingFailures === "number") {
    if (rule.remainingFailures <= 0) {
      mockFaultRules.delete(ruleKey);
      return "SUCCESS";
    }
    rule.remainingFailures -= 1;
    if (rule.remainingFailures <= 0) {
      mockFaultRules.delete(ruleKey);
    }
  }
  if (rule.mode === "TRANSIENT_FAILURE") {
    throw new NotificationDeliveryAdapterError(
      rule.code || "MOCK_TRANSIENT_UPSTREAM_503",
      rule.message || "Simulated transient upstream failure",
      true,
      false
    );
  }
  if (rule.mode === "TIMEOUT_UNCERTAIN") {
    throw new NotificationDeliveryAdapterError(
      rule.code || "MOCK_UPSTREAM_TIMEOUT",
      rule.message || "Simulated network timeout after request transmission (outcome uncertain)",
      true,
      true
    );
  }
  if (rule.mode === "PERMANENT_FAILURE") {
    throw new NotificationDeliveryAdapterError(
      rule.code || "MOCK_PERMANENT_REJECTED",
      rule.message || "Simulated permanent delivery rejection",
      false,
      false
    );
  }
  return "SUCCESS";
}

function createBaseMockAdapter(
  channel: NotificationChannel,
  providerName: string,
  validateDestination: (req: NotificationDeliveryRequest) => Promise<void> | void,
  extractPreview: (req: NotificationDeliveryRequest) => { titleOrSubject: string; bodyPreview: string }
): NotificationChannelAdapter {
  return {
    channel,
    providerName,
    async deliver(request: NotificationDeliveryRequest): Promise<NotificationAdapterSuccess> {
      assertMockAllowedInEnvironment(providerName, channel);
      consumeFaultRule(request);
      await validateDestination(request);

      const externalMessageId = `mock-${channel.toLowerCase()}-${crypto.randomUUID()}`;
      const deliveredAt = new Date();
      const preview = extractPreview(request);

      mockDeliveredRecords.push({
        deliveryId: request.deliveryId,
        notificationId: request.notificationId,
        recipientUserId: request.recipientUserId,
        channel,
        provider: providerName,
        idempotencyKey: request.idempotencyKey,
        externalMessageId,
        simulatedMock: true,
        titleOrSubject: preview.titleOrSubject,
        bodyPreview: preview.bodyPreview,
        deliveredAt,
      });

      if (env.NODE_ENV !== "test") {
        logger.info(
          {
            channel,
            provider: providerName,
            simulatedMock: true,
            notificationId: request.notificationId,
            deliveryId: request.deliveryId,
          },
          `[NotificationMockAdapter] Simulated ${channel} delivery`
        );
      }

      return {
        provider: providerName,
        externalMessageId,
        simulatedMock: true,
        deliveredAt,
      };
    },
  };
}

export const inAppNotificationAdapter: NotificationChannelAdapter = createBaseMockAdapter(
  NotificationChannel.IN_APP,
  "POSTGRES_IN_APP",
  () => undefined,
  (req) => ({ titleOrSubject: req.title, bodyPreview: req.body.slice(0, 120) })
);

export const mockEmailNotificationAdapter: NotificationChannelAdapter = createBaseMockAdapter(
  NotificationChannel.EMAIL,
  "MOCK_EMAIL_ADAPTER",
  (req) => {
    if (!req.recipientEmail) {
      throw new NotificationDeliveryAdapterError(
        "RECIPIENT_EMAIL_MISSING",
        "Recipient has no verified email address on record",
        false,
        false
      );
    }
  },
  (req) => ({
    titleOrSubject: req.emailSubject,
    bodyPreview: req.emailBodyHtml.slice(0, 120),
  })
);

export const mockSmsNotificationAdapter: NotificationChannelAdapter = createBaseMockAdapter(
  NotificationChannel.SMS,
  "MOCK_SMS_ADAPTER",
  (req) => {
    if (!req.recipientPhone) {
      throw new NotificationDeliveryAdapterError(
        "RECIPIENT_PHONE_MISSING",
        "Recipient has no phone number on record",
        false,
        false
      );
    }
  },
  (req) => ({ titleOrSubject: "SMS", bodyPreview: req.smsBody.slice(0, 120) })
);

export const mockPushNotificationAdapter: NotificationChannelAdapter = createBaseMockAdapter(
  NotificationChannel.PUSH,
  "MOCK_PUSH_ADAPTER",
  async (req) => {
    if (req.resolvePushTargets) {
      const targets = await req.resolvePushTargets();
      if (targets.length <= 0) {
        throw new NotificationDeliveryAdapterError(
          "NO_ACTIVE_PUSH_DEVICE",
          "Recipient has no active registered push devices",
          false,
          false
        );
      }
      return;
    }
    if (req.activeDeviceCount <= 0) {
      throw new NotificationDeliveryAdapterError(
        "NO_ACTIVE_PUSH_DEVICE",
        "Recipient has no active registered push devices",
        false,
        false
      );
    }
  },
  (req) => ({ titleOrSubject: req.pushTitle, bodyPreview: req.pushBody.slice(0, 120) })
);

export function getNotificationAdapter(channel: NotificationChannel): NotificationChannelAdapter {
  switch (channel) {
    case NotificationChannel.IN_APP:
      return inAppNotificationAdapter;
    case NotificationChannel.EMAIL:
      return mockEmailNotificationAdapter;
    case NotificationChannel.SMS:
      return mockSmsNotificationAdapter;
    case NotificationChannel.PUSH:
      return mockPushNotificationAdapter;
    default:
      throw new NotificationDeliveryAdapterError(
        "UNSUPPORTED_NOTIFICATION_CHANNEL",
        `Channel ${channel} is not configured in this release`,
        false,
        false
      );
  }
}

