import { DevicePlatform, NotificationAudienceRole, NotificationChannel } from "@prisma/client";

export interface PushDeliveryTargetToken {
  deviceId: string;
  platform: DevicePlatform;
  appRoleContext: NotificationAudienceRole | null;
  token: string;
}

export interface NotificationDeliveryRequest {
  deliveryId: string;
  notificationId: string;
  recipientUserId: string;
  channel: NotificationChannel;
  idempotencyKey: string;
  attemptNumber: number;
  title: string;
  body: string;
  emailSubject: string;
  emailBodyHtml: string;
  smsBody: string;
  pushTitle: string;
  pushBody: string;
  deepLink: string | null;
  recipientEmail: string | null;
  recipientPhone: string | null;
  activeDeviceCount: number;
  resolvePushTargets?: () => Promise<PushDeliveryTargetToken[]>;
}

export interface NotificationAdapterSuccess {
  provider: string;
  externalMessageId: string;
  simulatedMock: boolean;
  deliveredAt: Date;
}

export class NotificationDeliveryAdapterError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;
  public readonly uncertainOutcome: boolean;

  constructor(
    code: string,
    message: string,
    retryable = true,
    uncertainOutcome = false
  ) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.uncertainOutcome = uncertainOutcome;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface NotificationChannelAdapter {
  readonly channel: NotificationChannel;
  readonly providerName: string;
  deliver(request: NotificationDeliveryRequest): Promise<NotificationAdapterSuccess>;
}

