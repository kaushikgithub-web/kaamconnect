"use client";

import React, { useState } from "react";
import { AlertTriangle, X, CheckCircle2 } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Booking } from "@/types";
import { cancelDemoBooking } from "@/lib/storage";
import { Button } from "@/components/ui/Button";

interface CancelBookingModalProps {
  booking: Booking;
  isOpen: boolean;
  onClose: () => void;
  onCancelled: (updatedBooking: Booking) => void;
}

export const CancelBookingModal: React.FC<CancelBookingModalProps> = ({
  booking,
  isOpen,
  onClose,
  onCancelled,
}) => {
  const { t, language } = useLanguage();

  const CANCELLATION_REASONS = [
    { id: "mind", labelEn: "Changed my mind", labelHi: "योजना बदल गई" },
    { id: "not_needed", labelEn: "Appointment no longer required", labelHi: "अब आवश्यकता नहीं रही" },
    { id: "wrong_details", labelEn: "Incorrect booking details", labelHi: "गलत विवरण दर्ज हो गया" },
    { id: "found_other", labelEn: "Found another professional", labelHi: "अन्य कारीगर मिल गया" },
    { id: "other", labelEn: "Other reasons", labelHi: "अन्य कारण" },
  ];

  const [selectedReason, setSelectedReason] = useState(CANCELLATION_REASONS[0].labelEn);
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isConfirmedStep, setIsConfirmedStep] = useState(false);

  if (!isOpen) return null;

  // Validation: Check if booking is terminal
  const terminalStatuses = ["WORK_COMPLETED", "CUSTOMER_CONFIRMED", "PAID", "COMPLETED", "SETTLED"];
  const isTerminal = terminalStatuses.includes(booking.status);

  const handleConfirmCancel = () => {
    setIsSubmitting(true);
    setTimeout(() => {
      const updated = cancelDemoBooking(
        booking.bookingReference || booking.bookingCode || booking.id,
        selectedReason,
        notes
      );
      setIsSubmitting(false);
      if (updated) {
        onCancelled(updated);
        onClose();
      }
    }, 400);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-floating space-y-5 text-left relative animate-in fade-in zoom-in-95 duration-200">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-text-muted hover:text-navy-900 hover:bg-surface-secondary transition"
        >
          <X className="h-4 w-4" />
        </button>

        {isTerminal ? (
          <div className="text-center space-y-4 py-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600 border border-red-200">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-navy-900">
                {t("Cancellation Not Permitted", "रद्द करने की अनुमति नहीं है")}
              </h3>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t(
                  "This job has already been completed or settled. Completed services cannot be cancelled. If you faced any issues, please file a support ticket instead.",
                  "यह कार्य पहले ही पूर्ण या सेटल हो चुका है। पूर्ण हो चुकी सेवाएं रद्द नहीं की जा सकतीं। किसी समस्या हेतु सहायता टिकट दर्ज करें।"
                )}
              </p>
            </div>
            <Button variant="default" size="sm" onClick={onClose} className="w-full font-bold text-xs">
              {t("Close", "बंद करें")}
            </Button>
          </div>
        ) : !isConfirmedStep ? (
          <>
            <div className="space-y-1 pr-6">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-red-50 text-red-800 text-[10px] font-bold border border-red-200">
                <AlertTriangle className="h-3 w-3 text-red-600" />
                <span>{t("Cancel Booking Request", "बुकिंग निरस्तीकरण")}</span>
              </div>
              <h3 className="text-base font-bold text-navy-900">
                {t("Why do you want to cancel?", "बुकिंग रद्द करने का कारण क्या है?")}
              </h3>
              <p className="text-xs text-text-secondary">
                {t(
                  "Zero advance was charged. Cancellation is completely free.",
                  "कोई अग्रिम राशि नहीं ली गई थी। रद्दीकरण पूर्णतः निशुल्क है।"
                )}
              </p>
            </div>

            {/* Reason Selection */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-navy-900 block">
                {t("Select Reason", "कारण चुनें")} *
              </label>
              <div className="space-y-1.5">
                {CANCELLATION_REASONS.map((r) => (
                  <label
                    key={r.id}
                    className={`flex items-center justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition ${
                      selectedReason === r.labelEn
                        ? "border-navy-900 bg-surface-secondary font-semibold text-navy-900"
                        : "border-border hover:bg-slate-50 text-text-secondary"
                    }`}
                  >
                    <span>{language === "hi" ? r.labelHi : r.labelEn}</span>
                    <input
                      type="radio"
                      name="cancel_reason"
                      checked={selectedReason === r.labelEn}
                      onChange={() => setSelectedReason(r.labelEn)}
                      className="text-navy-900 focus:ring-0"
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Additional Explanation */}
            <div className="space-y-1">
              <label className="text-xs font-bold text-navy-900 block">
                {t("Additional Explanation (Optional)", "अतिरिक्त विवरण (वैकल्पिक)")}
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t("Help us improve our service...", "सेवा सुधार हेतु कुछ बताएं...")}
                className="w-full rounded-xl border border-border p-2.5 text-xs focus:outline-none focus:border-navy-900"
              />
            </div>

            <div className="pt-2 flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={onClose}
                className="flex-1 font-semibold text-xs"
              >
                {t("Keep Booking", "बुकिंग बनाए रखें")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setIsConfirmedStep(true)}
                className="flex-1 font-bold text-xs"
              >
                {t("Proceed to Cancel", "रद्द करने आगे बढ़ें")}
              </Button>
            </div>
          </>
        ) : (
          <div className="space-y-4 py-2 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600 border border-red-200">
              <AlertTriangle className="h-6 w-6" />
            </div>

            <div className="space-y-1">
              <h4 className="text-base font-bold text-navy-900">
                {t("Final Confirmation", "अंतिम पुष्टि")}
              </h4>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t(
                  `Are you sure you want to cancel booking ${booking.bookingCode}? This action cannot be reversed.`,
                  `क्या आप वाकई बुकिंग ${booking.bookingCode} को निरस्त करना चाहते हैं? यह क्रिया पूर्ववत नहीं की जा सकती।`
                )}
              </p>
              <div className="p-2.5 rounded-lg bg-surface-secondary border border-border text-[11px] text-text-muted mt-2">
                <span>{t("Reason: ", "कारण: ")}{selectedReason}</span>
              </div>
            </div>

            <div className="pt-2 flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsConfirmedStep(false)}
                disabled={isSubmitting}
                className="flex-1 font-semibold text-xs"
              >
                {t("Go Back", "वापस जाएं")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleConfirmCancel}
                disabled={isSubmitting}
                className="flex-1 font-bold text-xs"
              >
                {isSubmitting ? t("Cancelling...", "रद्द हो रहा है...") : t("Confirm Cancel", "हाँ, रद्द करें")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
