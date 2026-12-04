import {
  BookingStatus,
  CancellationActor,
  CancellationReasonCode,
  IntegrityReportCategory,
  IntegritySignalSeverity,
  Prisma,
} from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AdminPermission, assertAdminPermission } from "../security/admin-permissions";
import { AdminActorContext, PaginationQuery } from "./admin-directory.service";

const BYPASS_CANCELLATION_REASON_CODES = new Set<CancellationReasonCode>([
  CancellationReasonCode.PROVIDER_ASKED_DIRECT_PAYMENT,
  CancellationReasonCode.PROVIDER_ASKED_TO_CANCEL_PLATFORM_BOOKING,
  CancellationReasonCode.PROVIDER_CHANGED_PRICE_AFTER_ARRIVAL,
  CancellationReasonCode.PROVIDER_REQUESTED_OFF_PLATFORM_EXTRA_PAYMENT,
]);

export class IntegritySignalService {
  /**
   * Evaluates explainable, rule-based integrity signals at booking cancellation.
   * Signals are purely internal indicators — never proof, never auto-suspending providers,
   * never penalizing customers.
   */
  public async evaluateCancellationSignals(
    tx: Prisma.TransactionClient,
    input: {
      cancellationId: string;
      bookingId: string;
      customerId: string;
      providerId: string | null;
      cancelledByRole: CancellationActor;
      reasonCode: CancellationReasonCode | null;
      bookingStatusAtCancellation: BookingStatus;
      arrivalOrInspectionRecorded: boolean;
      quotationSubmitted: boolean;
    }
  ): Promise<void> {
    const windowStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    if (input.reasonCode && BYPASS_CANCELLATION_REASON_CODES.has(input.reasonCode)) {
      await tx.marketplaceIntegrityEvent.create({
        data: {
          eventType: "CANCELLATION_BYPASS_REASON",
          signalCode: `CANCEL_${input.reasonCode}`,
          severity: IntegritySignalSeverity.MEDIUM,
          bookingId: input.bookingId,
          providerId: input.providerId,
          customerId: input.customerId,
          cancellationId: input.cancellationId,
          ruleSummary: `Booking cancelled with customer-reported bypass reason ${input.reasonCode}. Indicator only; requires human investigation before any action.`,
          explanation: {
            reasonCode: input.reasonCode,
            cancelledByRole: input.cancelledByRole,
            bookingStatusAtCancellation: input.bookingStatusAtCancellation,
            arrivalOrInspectionRecorded: input.arrivalOrInspectionRecorded,
            quotationSubmitted: input.quotationSubmitted,
            autoSuspensionApplied: false,
            customerPenalized: false,
          },
        },
      });
    }

    if (input.providerId && input.arrivalOrInspectionRecorded) {
      const [postArrivalCount30d, repeatedPairCount30d] = await Promise.all([
        tx.bookingCancellation.count({
          where: {
            providerIdAtCancellation: input.providerId,
            arrivalOrInspectionRecorded: true,
            cancelledAt: { gte: windowStart },
          },
        }),
        tx.bookingCancellation.count({
          where: {
            providerIdAtCancellation: input.providerId,
            booking: { customerId: input.customerId },
            cancelledAt: { gte: windowStart },
          },
        }),
      ]);

      if (postArrivalCount30d >= 2) {
        await tx.marketplaceIntegrityEvent.create({
          data: {
            eventType: "REPEATED_POST_ARRIVAL_CANCELLATION",
            signalCode: input.quotationSubmitted
              ? "REPEATED_POST_INSPECTION_CANCELLATIONS"
              : "REPEATED_POST_ARRIVAL_CANCELLATIONS",
            severity:
              postArrivalCount30d >= 4
                ? IntegritySignalSeverity.HIGH
                : IntegritySignalSeverity.MEDIUM,
            bookingId: input.bookingId,
            providerId: input.providerId,
            customerId: input.customerId,
            cancellationId: input.cancellationId,
            ruleSummary: `Provider has ${postArrivalCount30d} cancellations after arrival/inspection within 30 days.`,
            explanation: {
              windowDays: 30,
              postArrivalCount30d,
              quotationSubmitted: input.quotationSubmitted,
              note: "Arrival or inspection followed by cancellation is an explainable pattern indicator only.",
            },
          },
        });
      }

      if (repeatedPairCount30d >= 2) {
        await tx.marketplaceIntegrityEvent.create({
          data: {
            eventType: "REPEATED_PAIR_CANCELLATIONS",
            signalCode: "SUSPICIOUS_CUSTOMER_PROVIDER_CANCELLATION_PAIR",
            severity: IntegritySignalSeverity.MEDIUM,
            bookingId: input.bookingId,
            providerId: input.providerId,
            customerId: input.customerId,
            cancellationId: input.cancellationId,
            ruleSummary: `Same customer-provider pair recorded ${repeatedPairCount30d} cancellations in 30 days.`,
            explanation: {
              windowDays: 30,
              repeatedPairCount30d,
            },
          },
        });
      }
    }

    if (
      input.providerId &&
      input.cancelledByRole === CancellationActor.PROVIDER &&
      input.quotationSubmitted
    ) {
      await tx.marketplaceIntegrityEvent.create({
        data: {
          eventType: "PROVIDER_CANCELLED_AFTER_QUOTE",
          signalCode: "PROVIDER_REJECTED_AFTER_QUOTATION",
          severity: IntegritySignalSeverity.MEDIUM,
          bookingId: input.bookingId,
          providerId: input.providerId,
          customerId: input.customerId,
          cancellationId: input.cancellationId,
          ruleSummary:
            "Provider cancelled booking after submitting a quotation.",
          explanation: {
            bookingStatusAtCancellation: input.bookingStatusAtCancellation,
            reasonCode: input.reasonCode,
          },
        },
      });
    }
  }

  /**
   * Emits explainable signal when a quotation revision increases total significantly (>50% and >=50000 paise).
   */
  public async evaluateQuotationRevisionSignal(
    tx: Prisma.TransactionClient,
    input: {
      bookingId: string;
      providerId: string;
      customerId: string;
      quotationId: string;
      previousTotalPaise: number;
      newTotalPaise: number;
      revisionNumber: number;
    }
  ): Promise<void> {
    if (
      input.previousTotalPaise > 0 &&
      input.newTotalPaise - input.previousTotalPaise >= 50000 &&
      input.newTotalPaise * 100 >= input.previousTotalPaise * 150
    ) {
      await tx.marketplaceIntegrityEvent.create({
        data: {
          eventType: "QUOTATION_PRICE_SPIKE",
          signalCode: "SIGNIFICANT_QUOTATION_REVISION_INCREASE",
          severity: IntegritySignalSeverity.LOW,
          bookingId: input.bookingId,
          providerId: input.providerId,
          customerId: input.customerId,
          quotationId: input.quotationId,
          ruleSummary: `Quotation revision #${input.revisionNumber} increased total from ${input.previousTotalPaise} to ${input.newTotalPaise} paise (>=50% and >=500 INR).`,
          explanation: {
            previousTotalPaise: input.previousTotalPaise,
            newTotalPaise: input.newTotalPaise,
            revisionNumber: input.revisionNumber,
          },
        },
      });
    }
  }

  /**
   * Emits internal explainable signal on new integrity report without altering ledger or suspending provider.
   */
  public async evaluateIntegrityReportSignal(
    tx: Prisma.TransactionClient,
    input: {
      reportId: string;
      bookingId: string;
      providerId: string | null;
      customerId: string;
      category: IntegrityReportCategory;
      reporterRole: string;
    }
  ): Promise<void> {
    const windowStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const recentProviderReports = input.providerId
      ? await tx.integrityReport.count({
          where: {
            providerId: input.providerId,
            createdAt: { gte: windowStart },
          },
        })
      : 1;

    await tx.marketplaceIntegrityEvent.create({
      data: {
        eventType: "INTEGRITY_REPORT_FILED",
        signalCode:
          recentProviderReports >= 2
            ? "REPEATED_INTEGRITY_REPORTS_FOR_PROVIDER"
            : `REPORT_${input.category}`,
        severity:
          recentProviderReports >= 3
            ? IntegritySignalSeverity.HIGH
            : recentProviderReports >= 2
              ? IntegritySignalSeverity.MEDIUM
              : IntegritySignalSeverity.LOW,
        bookingId: input.bookingId,
        providerId: input.providerId,
        customerId: input.customerId,
        reportId: input.reportId,
        ruleSummary: `${input.reporterRole} submitted ${input.category} integrity report (30d provider report count: ${recentProviderReports}).`,
        explanation: {
          category: input.category,
          reporterRole: input.reporterRole,
          recentProviderReports30d: recentProviderReports,
          autoSuspensionApplied: false,
          financialLedgerTouched: false,
        },
      },
    });
  }

  /**
   * Emits signal if accepted quotation / snapshot reconciliation does not match stored Booking total.
   */
  public async recordInvoiceDiscrepancySignal(
    tx: Prisma.TransactionClient,
    input: {
      bookingId: string;
      providerId: string | null;
      customerId: string;
      expectedTotalPaise: number;
      observedTotalPaise: number;
    }
  ): Promise<void> {
    if (input.expectedTotalPaise === input.observedTotalPaise) {
      return;
    }
    await tx.marketplaceIntegrityEvent.create({
      data: {
        eventType: "INVOICE_RECONCILIATION_DISCREPANCY",
        signalCode: "ACCEPTED_QUOTATION_INVOICE_MISMATCH",
        severity: IntegritySignalSeverity.HIGH,
        bookingId: input.bookingId,
        providerId: input.providerId,
        customerId: input.customerId,
        ruleSummary: `Reconciled accepted work total (${input.expectedTotalPaise} paise) differs from booking stored total (${input.observedTotalPaise} paise).`,
        explanation: {
          expectedTotalPaise: input.expectedTotalPaise,
          observedTotalPaise: input.observedTotalPaise,
          deltaPaise: input.observedTotalPaise - input.expectedTotalPaise,
        },
      },
    });
  }

  public async listAdminIntegrityEvents(
    actor: AdminActorContext,
    query: PaginationQuery & {
      providerId?: string;
      bookingId?: string;
      severity?: IntegritySignalSeverity;
      signalCode?: string;
    }
  ) {
    assertAdminPermission(actor, AdminPermission.INTEGRITY_REPORTS_READ);

    const where: Prisma.MarketplaceIntegrityEventWhereInput = {
      ...(query.providerId ? { providerId: query.providerId } : {}),
      ...(query.bookingId ? { bookingId: query.bookingId } : {}),
      ...(query.severity ? { severity: query.severity } : {}),
      ...(query.signalCode ? { signalCode: query.signalCode } : {}),
    };

    const [items, total, bySeverity] = await Promise.all([
      prisma.marketplaceIntegrityEvent.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          eventType: true,
          signalCode: true,
          severity: true,
          bookingId: true,
          providerId: true,
          cancellationId: true,
          reportId: true,
          quotationId: true,
          ruleSummary: true,
          explanation: true,
          createdAt: true,
        },
      }),
      prisma.marketplaceIntegrityEvent.count({ where }),
      prisma.marketplaceIntegrityEvent.groupBy({
        by: ["severity"],
        where,
        _count: { _all: true },
      }),
    ]);

    return {
      items,
      summary: {
        total,
        bySeverity: bySeverity.reduce<Record<string, number>>((acc, row) => {
          acc[row.severity] = row._count._all;
          return acc;
        }, {}),
      },
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }
}

export const integritySignalService = new IntegritySignalService();
