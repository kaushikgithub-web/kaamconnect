"use client";

import React, { useState } from "react";
import { MessageSquare, X, CheckCircle2, AlertCircle, Copy, Check } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Booking, DemoComplaint } from "@/types";
import { saveDemoComplaint } from "@/lib/storage";
import { Button } from "@/components/ui/Button";

interface ComplaintModalProps {
  booking: Booking;
  isOpen: boolean;
  onClose: () => void;
  onComplaintSubmitted?: (complaint: DemoComplaint) => void;
}

export const ComplaintModal: React.FC<ComplaintModalProps> = ({
  booking,
  isOpen,
  onClose,
  onComplaintSubmitted,
}) => {
  const { t, language } = useLanguage();

  const CATEGORIES = [
    { id: "PROVIDER_NOT_ARRIVED", labelEn: "Provider did not arrive", labelHi: "कारीगर उपस्थित नहीं हुआ" },
    { id: "WORK_QUALITY", labelEn: "Work quality issue", labelHi: "कार्य की गुणवत्ता में कमी" },
    { id: "PRICING_DISPUTE", labelEn: "Pricing / billing dispute", labelHi: "बिलिंग अथवा दर में विवाद" },
    { id: "BEHAVIOUR", labelEn: "Provider behaviour / conduct", labelHi: "कारीगर का व्यवहार अनुचित" },
    { id: "BOOKING_ISSUE", labelEn: "Booking / scheduling issue", labelHi: "समय अथवा बुकिंग संबंधी समस्या" },
    { id: "OTHER", labelEn: "Other feedback", labelHi: "अन्य कोई समस्या" },
  ];

  const [category, setCategory] = useState<DemoComplaint["category"]>("WORK_QUALITY");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submittedTicket, setSubmittedTicket] = useState<string | null>(null);
  const [isCopied, setIsCopied] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || description.trim().length < 10) {
      setError(
        t(
          "Please describe the issue in at least 10 characters.",
          "कृपया समस्या का विवरण कम से कम 10 अक्षरों में लिखें।"
        )
      );
      return;
    }

    const ticketId = `TKT-LKO-${Math.floor(10000 + Math.random() * 90000)}`;
    const categoryObj = CATEGORIES.find((c) => c.id === category) || CATEGORIES[0];

    const newComplaint: DemoComplaint = {
      id: `cmp-${Date.now()}`,
      ticketId,
      bookingReference: booking.bookingReference || booking.bookingCode || booking.id,
      category,
      categoryLabel: language === "hi" ? categoryObj.labelHi : categoryObj.labelEn,
      description: description.trim(),
      status: "SUBMITTED",
      createdAt: new Date().toISOString(),
    };

    saveDemoComplaint(newComplaint);
    setSubmittedTicket(ticketId);

    if (onComplaintSubmitted) {
      onComplaintSubmitted(newComplaint);
    }
  };

  const handleCopyTicket = () => {
    if (submittedTicket && typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(submittedTicket);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    }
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

        {submittedTicket ? (
          <div className="text-center space-y-4 py-2">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200">
              <CheckCircle2 className="h-8 w-8" />
            </div>

            <div className="space-y-1">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 block">
                {t("Ticket Registered", "टिकट सफलतापूर्वक दर्ज")}
              </span>
              <h3 className="text-base font-bold text-navy-900">
                {t("Support Ticket Created", "सहायता टिकट दर्ज")}
              </h3>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t(
                  "Your issue has been recorded locally in the demo storage for booking reference ",
                  "आपकी समस्या बुकिंग संदर्भ "
                )}
                <span className="font-mono font-bold text-navy-900">
                  {booking.bookingCode}
                </span>
                .
              </p>
            </div>

            {/* Ticket Pill */}
            <div className="inline-flex items-center gap-3 bg-surface-secondary border border-border px-4 py-2 rounded-xl">
              <div>
                <span className="text-[9px] uppercase font-bold text-text-muted block text-left">
                  {t("Support Ticket ID", "टिकट संदर्भ कोड")}
                </span>
                <span className="font-mono text-sm font-black text-navy-900">
                  {submittedTicket}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCopyTicket}
                className="p-1 rounded hover:bg-white text-text-muted hover:text-navy-900 transition"
                title="Copy ticket"
              >
                {isCopied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>

            {/* Demo Notice */}
            <div className="rounded-xl bg-blue-50 border border-blue-200 p-3 text-[11px] text-blue-900 text-left">
              <strong>{t("Demo Notice: ", "डेमो सूचना: ")}</strong>
              {t(
                "This support ticket is saved locally in your browser. In commercial operations, our customer escalation desk responds within 2 hours.",
                "यह टिकट ब्राउज़र में सुरक्षित रखा गया है। वाणिज्यिक संचालन में 2 घंटे के भीतर ग्राहक सहायता टीम संपर्क करती है।"
              )}
            </div>

            <Button variant="default" size="sm" onClick={onClose} className="w-full font-bold text-xs">
              {t("Done", "समाप्त")}
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1 pr-6">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-orange-50 text-accent text-[10px] font-bold border border-orange-200">
                <MessageSquare className="h-3 w-3 text-accent" />
                <span>{t("Customer Support", "ग्राहक सहायता")}</span>
              </div>
              <h3 className="text-base font-bold text-navy-900">
                {t("File Issue / Complaint", "समस्या अथवा शिकायत दर्ज करें")}
              </h3>
              <p className="text-xs text-text-secondary">
                {t("Booking Reference: ", "बुकिंग संदर्भ: ")}
                <span className="font-mono font-bold text-navy-900">{booking.bookingCode}</span>
              </p>
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Category Dropdown */}
            <div className="space-y-1">
              <label className="text-xs font-bold text-navy-900 block">
                {t("Issue Category", "शिकायत श्रेणी")} *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as any)}
                className="w-full rounded-xl border border-border bg-white px-3 py-2 text-xs text-navy-900 focus:outline-none focus:border-navy-900"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {language === "hi" ? c.labelHi : c.labelEn}
                  </option>
                ))}
              </select>
            </div>

            {/* Description */}
            <div className="space-y-1">
              <label className="text-xs font-bold text-navy-900 block">
                {t("Describe the problem", "समस्या का विस्तृत विवरण")} *
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={t(
                  "Explain what went wrong or how we can assist you...",
                  "विस्तार से बताएं कि क्या समस्या आई..."
                )}
                className="w-full rounded-xl border border-border p-2.5 text-xs text-navy-900 focus:outline-none focus:border-navy-900"
              />
            </div>

            <div className="pt-2 flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onClose}
                className="flex-1 font-semibold text-xs"
              >
                {t("Cancel", "रद्द करें")}
              </Button>
              <Button
                type="submit"
                variant="accent"
                size="sm"
                className="flex-1 font-bold text-xs"
              >
                {t("Submit Ticket", "शिकायत दर्ज करें")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
