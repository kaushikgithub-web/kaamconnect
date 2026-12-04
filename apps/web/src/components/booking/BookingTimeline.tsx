"use client";

import React from "react";
import { Check, Clock, AlertTriangle, XCircle, ArrowRight } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Booking } from "@/types";
import { getTimelineForBooking, getStatusConfig } from "@/lib/statusConfig";

interface BookingTimelineProps {
  booking: Booking;
  compact?: boolean;
}

export const BookingTimeline: React.FC<BookingTimelineProps> = ({
  booking,
  compact = false,
}) => {
  const { language } = useLanguage();
  const timelineEvents = getTimelineForBooking(booking);
  const statusMeta = getStatusConfig(booking.status);
  const isCancelled = booking.status === "CANCELLED";
  const isDisputed = booking.status === "DISPUTED";

  return (
    <div className="space-y-4">
      {/* Cancellation / Dispute Banner if applicable */}
      {isCancelled && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 flex items-start gap-2.5">
          <XCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="font-bold block">
              {language === "hi" ? "बुकिंग निरस्त कर दी गई है" : "Booking Has Been Cancelled"}
            </span>
            <p className="text-[11px] text-red-800 leading-relaxed">
              {booking.cancellation?.reason ||
                (language === "hi"
                  ? "ग्राहक के अनुरोध पर यह बुकिंग निरस्त हुई।"
                  : "This booking was cancelled upon customer request.")}
            </p>
          </div>
        </div>
      )}

      {isDisputed && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <span className="font-bold block">
              {language === "hi" ? "सहायता टिकट समीक्षाधीन" : "Support Dispute Under Review"}
            </span>
            <p className="text-[11px] text-amber-800 leading-relaxed">
              {language === "hi"
                ? "आपकी समस्या को प्राथमिकता के साथ जांचा जा रहा है।"
                : "A customer ticket has been filed and our support team is inspecting the case."}
            </p>
          </div>
        </div>
      )}

      {/* Stepper Timeline List */}
      <div className="relative pl-6 space-y-5 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-border">
        {timelineEvents.map((step, idx) => {
          const isCompleted = step.isCompleted;
          const isCurrent = step.isCurrent;

          return (
            <div key={idx} className="relative flex items-start gap-3">
              {/* Node Indicator */}
              <div
                className={`absolute -left-6 flex h-4 w-4 items-center justify-center rounded-full border-2 transition-all ${
                  isCancelled && isCurrent
                    ? "border-red-600 bg-red-600 text-white"
                    : isCompleted
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : isCurrent
                    ? "border-accent bg-accent text-white ring-4 ring-orange-100"
                    : "border-slate-300 bg-white"
                }`}
              >
                {isCancelled && isCurrent ? (
                  <XCircle className="h-2.5 w-2.5 stroke-[3]" />
                ) : isCompleted ? (
                  <Check className="h-2.5 w-2.5 stroke-[3]" />
                ) : isCurrent ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                ) : null}
              </div>

              {/* Step Content */}
              <div className="flex-1 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <h4
                    className={`text-xs font-bold leading-tight ${
                      isCompleted || isCurrent ? "text-navy-900" : "text-text-muted"
                    }`}
                  >
                    {language === "hi" ? step.titleHi : step.titleEn}
                  </h4>
                  {step.timestamp && (
                    <span className="text-[10px] text-text-muted font-mono shrink-0">
                      {step.timestamp}
                    </span>
                  )}
                </div>

                {!compact && (
                  <p
                    className={`text-[11px] leading-relaxed ${
                      isCompleted || isCurrent ? "text-text-secondary" : "text-text-muted/80"
                    }`}
                  >
                    {language === "hi" ? step.descriptionHi : step.descriptionEn}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
