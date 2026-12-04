"use client";

import React, { useState } from "react";
import {
  FileText,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Clock,
  ShieldCheck,
  Check,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Quotation, Booking } from "@/types";
import { formatCurrency } from "@/lib/utils";
import { saveQuotationDecision } from "@/lib/storage";
import { Button } from "@/components/ui/Button";

interface QuotationCardProps {
  booking: Booking;
  onDecisionApplied?: (updatedBooking: Booking) => void;
}

export const QuotationCard: React.FC<QuotationCardProps> = ({
  booking,
  onDecisionApplied,
}) => {
  const { t, language } = useLanguage();
  const quotation = booking.quotation;

  const [confirmAction, setConfirmAction] = useState<"APPROVED" | "REJECTED" | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  if (!quotation) {
    return null;
  }

  const isPending = quotation.status === "PENDING_APPROVAL";
  const isApproved = quotation.status === "APPROVED";
  const isRejected = quotation.status === "REJECTED";

  const handleDecision = (decision: "APPROVED" | "REJECTED") => {
    setIsProcessing(true);
    setTimeout(() => {
      const updated = saveQuotationDecision(
        booking.bookingReference || booking.bookingCode || booking.id,
        decision
      );
      setIsProcessing(false);
      setConfirmAction(null);
      if (updated && onDecisionApplied) {
        onDecisionApplied(updated);
      }
    }, 400);
  };

  return (
    <div className="rounded-2xl border border-border bg-white p-5 sm:p-6 shadow-subtle space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between pb-3 border-b border-border">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase font-bold text-text-muted">
              {t("INSPECTION QUOTATION", "निरीक्षण उपरांत कोटेशन")}
            </span>
            <span className="font-mono text-xs font-bold text-navy-900">
              {quotation.quotationNumber}
            </span>
          </div>
          <h3 className="text-sm font-bold text-navy-900 mt-0.5">
            {t("Formal Work Scope Estimate", "औपचारिक कार्य दायरा एवं दर")}
          </h3>
        </div>

        {/* Status Badge */}
        <div>
          {isPending && (
            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
              {t("Awaiting Your Approval", "आपकी सहमति प्रतीक्षारत")}
            </span>
          )}
          {isApproved && (
            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center gap-1">
              <Check className="h-3 w-3 stroke-[3]" />
              <span>{t("Quotation Approved", "कोटेशन स्वीकृत")}</span>
            </span>
          )}
          {isRejected && (
            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-red-50 text-red-800 border border-red-200">
              {t("Quotation Declined", "कोटेशन अस्वीकृत")}
            </span>
          )}
        </div>
      </div>

      {/* Scope Notes */}
      {quotation.notes && (
        <div className="rounded-xl bg-surface-secondary p-3 text-xs text-text-secondary border border-border">
          <span className="font-bold text-navy-900 block mb-0.5">
            {t("Job Scope & Breakdown Notes:", "कार्य दायरा व विवरण:")}
          </span>
          <p className="leading-relaxed">{quotation.notes}</p>
        </div>
      )}

      {/* Charges Breakdown */}
      <div className="space-y-2 text-xs">
        <div className="flex justify-between items-center text-text-secondary">
          <span>{t("Labour & Workmanship Charges", "कारीगरी व मजदूरी शुल्क")}</span>
          <span className="font-semibold text-navy-900">
            {formatCurrency(quotation.laborCharges)}
          </span>
        </div>

        <div className="flex justify-between items-center text-text-secondary">
          <span>{t("Estimated Material & Spares (At Cost)", "सामग्री व पार्ट्स (वास्तविक लागत)")}</span>
          <span className="font-semibold text-navy-900">
            {formatCurrency(quotation.materialCharges)}
          </span>
        </div>

        {quotation.otherCharges !== undefined && quotation.otherCharges > 0 && (
          <div className="flex justify-between items-center text-text-secondary">
            <span>{t("Safety, Disposal & Misc.", "सुरक्षा व अन्य शुल्क")}</span>
            <span className="font-semibold text-navy-900">
              {formatCurrency(quotation.otherCharges)}
            </span>
          </div>
        )}

        <div className="pt-2 border-t border-border flex justify-between items-center text-sm font-extrabold text-navy-900">
          <div>
            <span>{t("Total Approved Quotation", "कुल कोटेशन राशि")}</span>
            <span className="text-[10px] text-text-muted font-normal block">
              {t("Illustrative demonstration estimate", "सांकेतिक प्रदर्शन राशि")}
            </span>
          </div>
          <span className="text-base text-accent">
            {formatCurrency(quotation.totalAmount)}
          </span>
        </div>
      </div>

      {/* Quotation Validity */}
      {quotation.validityHours && isPending && (
        <div className="flex items-center gap-1.5 text-[11px] text-text-muted pt-1">
          <Clock className="h-3.5 w-3.5 text-accent" />
          <span>
            {t(
              `Quotation valid for ${quotation.validityHours} hours from submission.`,
              `यह कोटेशन प्रस्तुति से ${quotation.validityHours} घंटे तक मान्य है।`
            )}
          </span>
        </div>
      )}

      {/* Decision Actions for Customer */}
      {isPending && (
        <div className="pt-3 border-t border-border flex flex-col sm:flex-row gap-2.5">
          <Button
            type="button"
            variant="accent"
            size="sm"
            onClick={() => setConfirmAction("APPROVED")}
            className="flex-1 font-bold text-xs h-9 justify-center rounded-xl"
          >
            <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
            <span>{t("Approve Quotation", "कोटेशन स्वीकार करें")}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmAction("REJECTED")}
            className="flex-1 font-semibold text-xs h-9 justify-center rounded-xl text-red-600 border-red-200 hover:bg-red-50"
          >
            <XCircle className="h-3.5 w-3.5 mr-1 text-red-500" />
            <span>{t("Decline Quotation", "अस्वीकार करें")}</span>
          </Button>
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-floating space-y-4 text-center">
            <div
              className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full border ${
                confirmAction === "APPROVED"
                  ? "bg-emerald-50 text-emerald-600 border-emerald-200"
                  : "bg-red-50 text-red-600 border-red-200"
              }`}
            >
              {confirmAction === "APPROVED" ? (
                <CheckCircle2 className="h-6 w-6" />
              ) : (
                <XCircle className="h-6 w-6" />
              )}
            </div>

            <div className="space-y-1">
              <h4 className="text-base font-bold text-navy-900">
                {confirmAction === "APPROVED"
                  ? t("Confirm Quotation Approval?", "कोटेशन स्वीकृत करें?")
                  : t("Decline This Quotation?", "कोटेशन अस्वीकार करें?")}
              </h4>
              <p className="text-xs text-text-secondary leading-relaxed">
                {confirmAction === "APPROVED"
                  ? t(
                      `You are approving the demo quotation of ${formatCurrency(
                        quotation.totalAmount
                      )}. The technician will be authorized to proceed with the job. Payment is due only after work completion.`,
                      `${formatCurrency(quotation.totalAmount)} की कोटेशन स्वीकृत कर रहे हैं। काम पूरा होने पर ही भुगतान करना होगा।`
                    )
                  : t(
                      "Declining the quotation will cancel this booking. No fees will be charged.",
                      "कोटेशन अस्वीकार करने पर यह बुकिंग निरस्त कर दी जाएगी। कोई शुल्क नहीं लगेगा।"
                    )}
              </p>
            </div>

            <div className="flex gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmAction(null)}
                disabled={isProcessing}
                className="flex-1 font-semibold text-xs"
              >
                {t("Back", "पीछे")}
              </Button>
              <Button
                variant={confirmAction === "APPROVED" ? "accent" : "destructive"}
                size="sm"
                onClick={() => handleDecision(confirmAction)}
                disabled={isProcessing}
                className="flex-1 font-bold text-xs"
              >
                {isProcessing
                  ? t("Updating...", "अपडेट हो रहा है...")
                  : confirmAction === "APPROVED"
                  ? t("Yes, Approve", "स्वीकृत करें")
                  : t("Yes, Decline", "अस्वीकार करें")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
