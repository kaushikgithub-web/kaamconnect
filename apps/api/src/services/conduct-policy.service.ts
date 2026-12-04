import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AppError } from "../types";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { AdminActorContext } from "./admin-directory.service";
import { RequestMeta } from "./admin-auth.service";
import { appendAdminAuditLog } from "./admin-audit.service";
import { notificationPublisherService } from "./notifications";

export const DEFAULT_CONDUCT_TERMS = [
  "No forced cancellation to bypass KaamConnect.",
  "No solicitation of direct payment for platform-generated bookings.",
  "No hiding work completed through platform bookings.",
  "No unauthorised additional charges.",
  "No manipulation of quotations or completion status.",
  "Accurate reporting of work and materials.",
  "Permitted customer communication only.",
  "Subject to fair dispute, investigation, and appeal processes.",
];

export function computePolicyHash(input: {
  versionNumber: number;
  title: string;
  contentMarkdown: string;
}): string {
  return crypto
    .createHash("sha256")
    .update(`${input.versionNumber}:${input.title}:${input.contentMarkdown}`, "utf8")
    .digest("hex");
}

export class ConductPolicyService {
  /**
   * Publishes a new versioned Provider Code of Conduct atomically.
   * Never mutates previous acknowledgements or historical versions.
   */
  public async publishPolicyVersion(
    actor: AdminActorContext,
    input: {
      title: string;
      contentMarkdown: string;
      requiresReacceptance?: boolean;
    },
    meta: RequestMeta
  ) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_OPERATIONS_MANAGE);

    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('CONDUCT_POLICY_PUBLISH'))`;

      const latest = await tx.conductPolicyVersion.findFirst({
        orderBy: { versionNumber: "desc" },
        select: { versionNumber: true },
      });
      const nextVersion = (latest?.versionNumber ?? 0) + 1;
      const policyHash = computePolicyHash({
        versionNumber: nextVersion,
        title: input.title,
        contentMarkdown: input.contentMarkdown,
      });

      await tx.conductPolicyVersion.updateMany({
        where: { isActive: true },
        data: { isActive: false },
      });

      const created = await tx.conductPolicyVersion.create({
        data: {
          versionNumber: nextVersion,
          title: input.title,
          contentMarkdown: input.contentMarkdown,
          policyHash,
          requiresReacceptance: input.requiresReacceptance ?? true,
          isActive: true,
          publishedAt: new Date(),
          publishedByAdminId: actor.userId,
        },
      });

      await appendAdminAuditLog(
        {
          adminUserId: actor.userId,
          actorRole: actor.role,
          actionType: "ADMIN_CONDUCT_POLICY_PUBLISHED",
          targetEntityType: "CONDUCT_POLICY_VERSION",
          targetEntityId: created.id,
          description: `Published Code of Conduct v${created.versionNumber} (${created.title})`,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          diffSnapshot: {
            after: {
              versionNumber: created.versionNumber,
              policyHash: created.policyHash,
              requiresReacceptance: created.requiresReacceptance,
            },
          },
        },
        tx
      );

      if (created.requiresReacceptance) {
        const activeProviders = await tx.providerProfile.findMany({
          where: {
            deactivatedAt: null,
            user: { status: "ACTIVE", deletedAt: null },
          },
          select: { userId: true },
          take: 500,
        });
        for (const p of activeProviders) {
          await notificationPublisherService.publishInTx(tx, {
            recipientUserId: p.userId,
            templateKey: "PROVIDER_CONDUCT_POLICY_UPDATED",
            idempotencyKey: `conduct_policy:${created.id}:provider:${p.userId}`,
            deepLink: `/provider/conduct-policy`,
            variables: {
              policyVersion: String(created.versionNumber),
              policyTitle: created.title,
            },
          });
        }
      }

      return created;
    });
  }

  public async listPolicies(actor: AdminActorContext) {
    assertAdminPermission(actor, AdminPermission.PROVIDERS_READ);
    return prisma.conductPolicyVersion.findMany({
      orderBy: { versionNumber: "desc" },
      include: {
        _count: { select: { acknowledgements: true } },
      },
    });
  }

  public async getProviderConductStatus(providerId: string) {
    const [activePolicy, acknowledgements] = await Promise.all([
      prisma.conductPolicyVersion.findFirst({
        where: { isActive: true },
        orderBy: { versionNumber: "desc" },
      }),
      prisma.providerConductAcknowledgement.findMany({
        where: { providerId },
        orderBy: { acceptedAt: "desc" },
        select: {
          id: true,
          policyVersionId: true,
          policyVersionNumber: true,
          policyHashSnapshot: true,
          acceptedAt: true,
        },
      }),
    ]);

    if (!activePolicy) {
      return {
        activePolicy: null,
        isAcknowledged: true,
        requiresAction: false,
        acknowledgements,
      };
    }

    const currentAck = acknowledgements.find(
      (a) => a.policyVersionId === activePolicy.id
    );
    const hasAnyPriorAck = acknowledgements.length > 0;
    const isCompliant = activePolicy.requiresReacceptance
      ? Boolean(currentAck)
      : Boolean(currentAck || hasAnyPriorAck);

    return {
      activePolicy: {
        id: activePolicy.id,
        versionNumber: activePolicy.versionNumber,
        title: activePolicy.title,
        contentMarkdown: activePolicy.contentMarkdown,
        policyHash: activePolicy.policyHash,
        requiresReacceptance: activePolicy.requiresReacceptance,
        publishedAt: activePolicy.publishedAt,
      },
      isAcknowledged: Boolean(currentAck),
      requiresAction: !isCompliant,
      acknowledgements,
    };
  }

  public async acknowledgeActivePolicy(
    providerId: string,
    providerUserId: string,
    input: { policyVersionId: string },
    meta: RequestMeta
  ) {
    return prisma.$transaction(async (tx) => {
      const policy = await tx.conductPolicyVersion.findUnique({
        where: { id: input.policyVersionId },
      });

      if (!policy || !policy.isActive) {
        throw new AppError(
          "Specified Code of Conduct policy version is not currently active.",
          409,
          "INACTIVE_CONDUCT_POLICY"
        );
      }

      const existing = await tx.providerConductAcknowledgement.findUnique({
        where: {
          policyVersionId_providerId: {
            policyVersionId: policy.id,
            providerId,
          },
        },
      });

      if (existing) {
        return {
          alreadyAcknowledged: true,
          acknowledgement: existing,
        };
      }

      const acknowledgement = await tx.providerConductAcknowledgement.create({
        data: {
          policyVersionId: policy.id,
          policyVersionNumber: policy.versionNumber,
          policyHashSnapshot: policy.policyHash,
          providerId,
          userId: providerUserId,
          ipAddress: meta.ipAddress ?? null,
          userAgent: meta.userAgent ? meta.userAgent.slice(0, 255) : null,
        },
      });

      return {
        alreadyAcknowledged: false,
        acknowledgement,
      };
    });
  }

  /**
   * Guards provider marketplace actions when an active mandatory policy version exists.
   * Safe when no ConductPolicyVersion is published (preserves prior suites without policy fixtures).
   */
  public async assertProviderConductCompliant(
    tx: Prisma.TransactionClient | typeof prisma,
    providerId: string
  ): Promise<void> {
    const activePolicy = await tx.conductPolicyVersion.findFirst({
      where: { isActive: true },
      orderBy: { versionNumber: "desc" },
      select: {
        id: true,
        versionNumber: true,
        requiresReacceptance: true,
      },
    });

    if (!activePolicy) {
      return;
    }

    const ack = await tx.providerConductAcknowledgement.findUnique({
      where: {
        policyVersionId_providerId: {
          policyVersionId: activePolicy.id,
          providerId,
        },
      },
      select: { id: true },
    });

    if (ack) {
      return;
    }

    if (!activePolicy.requiresReacceptance) {
      const anyAck = await tx.providerConductAcknowledgement.findFirst({
        where: { providerId },
        select: { id: true },
      });
      if (anyAck) {
        return;
      }
    }

    throw new AppError(
      `Acceptance of Code of Conduct v${activePolicy.versionNumber} is required before performing partner actions.`,
      403,
      "CONDUCT_POLICY_ACCEPTANCE_REQUIRED",
      true,
      { requiredPolicyVersion: activePolicy.versionNumber, policyVersionId: activePolicy.id }
    );
  }
}

export const conductPolicyService = new ConductPolicyService();
