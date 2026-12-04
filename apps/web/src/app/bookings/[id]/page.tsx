"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  Calendar,
  Clock,
  MapPin,
  User,
  Phone,
  ArrowLeft,
  FileQuestion,
  ShieldCheck,
  Truck,
  FileText,
  AlertTriangle,
  MessageSquare,
  XCircle,
  Camera,
  Share2,
  Copy,
  Check,
  CreditCard,
  Sparkles,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { getDemoBookingByReference, getPhotosFromIndexedDB, DemoBookingPhoto } from "@/lib/storage";
import { Booking } from "@/types";
import { getStatusConfig } from "@/lib/statusConfig";
import { PRICING_CONFIG } from "@/lib/constants";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { BookingTimeline } from "@/components/booking/BookingTimeline";
import { ProviderAssignmentCard } from "@/components/booking/ProviderAssignmentCard";
import { QuotationCard } from "@/components/booking/QuotationCard";
import { CancelBookingModal } from "@/components/booking/CancelBookingModal";
import { ComplaintModal } from "@/components/booking/ComplaintModal";

export default function BookingDetailPage() {
  const params = useParams();
  const router = useRouter();
  const rawId = params?.id as string;
  const { t, language } = useLanguage();

  const [booking, setBooking] = useState<Booking | null>(null);
  const [photos, setPhotos] = useState<DemoBookingPhoto[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isCopied, setIsCopied] = useState(false);

  // Modals state
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showComplaintModal, setShowComplaintModal] = useState(false);

  useEffect(() => {
    if (rawId) {
      const found = getDemoBookingByReference(rawId);
      if (found) {
        setBooking(found);
        getPhotosFromIndexedDB(found.bookingReference || found.bookingCode).then((p) => {
          if (p && p.length > 0) setPhotos(p);
        });
      }
    }
    setHasLoaded(true);
  }, [rawId]);

  const handleCopyRef = () => {
    const code = booking?.bookingReference || booking?.bookingCode || rawId;
    if (code && typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(code);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    }
  };

  // Masking phone helper: "+91 98765 43210" -> "+91 98*** ***10"
  const maskPhone = (phoneStr: string) => {
    if (!phoneStr) return "";
    const clean = phoneStr.trim();
    if (clean.length < 8) return clean;
    const start = clean.slice(0, 5);
    const end = clean.slice(-2);
    return `${start}*** ***${end}`;
  };

  // Loading State
  if (!hasLoaded) {
    return (
      <div className="min-h-screen bg-surface-secondary flex items-center justify-center p-6 text-xs text-text-muted">
        {t("Loading booking details...", "बुकिंग विवरण लोड हो रहा है...")}
      </div>
    );
  }

  // Proper Not-Found State
  if (!booking) {
    return (
      <div className="min-h-screen bg-surface-secondary py-14 sm:py-20">
        <div className="mx-auto max-w-lg px-4 sm:px-6 text-center space-y-6">
          <div className="rounded-2xl border border-border bg-white p-8 shadow-subtle space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600 border border-amber-200">
              <FileQuestion className="h-7 w-7" />
            </div>

            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-extrabold text-navy-900">
                {t("Booking Not Found", "बुकिंग नहीं मिली")}
              </h1>
              <p className="text-xs text-text-secondary leading-relaxed max-w-sm mx-auto">
                {t(
                  `No booking matches reference ID "${rawId}". It may have expired or was created in a different browser session.`,
                  `संदर्भ कोड "${rawId}" के लिए कोई बुकिंग नहीं मिली। कृपया अपनी सहेजी गई बुकिंग्स देखें।`
                )}
              </p>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row gap-3">
              <Link href="/bookings" className="flex-1">
                <Button variant="default" size="md" className="w-full font-bold text-xs h-10 justify-center rounded-xl">
                  {t("Back to My Bookings", "मेरी बुकिंग्स पर जाएं")}
                </Button>
              </Link>
              <Link href="/services" className="flex-1">
                <Button variant="outline" size="md" className="w-full font-semibold text-xs h-10 justify-center rounded-xl">
                  {t("Browse Services", "सेवाएं देखें")}
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const targetRef = booking.bookingReference || booking.bookingCode || booking.id;
  const statusMeta = getStatusConfig(booking.status);
  const isQuote = booking.pricingType === "QUOTE";
  const isTerminal = ["WORK_COMPLETED", "CUSTOMER_CONFIRMED", "PAID", "COMPLETED", "SETTLED"].includes(
    booking.status
  );
  const isCancelled = booking.status === "CANCELLED";

  return (
    <div className="min-h-screen bg-surface-secondary py-8 sm:py-12">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Navigation Breadcrumb Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/bookings"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-text-secondary hover:text-navy-900 transition"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t("Back to My Bookings", "मेरी बुकिंग्स")}</span>
          </Link>

          <div className="flex items-center gap-2">
            <span className="font-mono text-xs sm:text-sm font-extrabold text-navy-900 bg-white px-3 py-1 rounded-xl border border-border">
              {targetRef}
            </span>
            <button
              type="button"
              onClick={handleCopyRef}
              className="p-1.5 rounded-lg border border-border bg-white text-text-muted hover:text-navy-900 transition"
              title="Copy Reference"
            >
              {isCopied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Section A: Header Card */}
        <div className="rounded-2xl border border-border bg-white p-6 shadow-subtle space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              {booking.category && (
                <span className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
                  {booking.category}
                </span>
              )}
              <h1 className="text-xl sm:text-2xl font-extrabold text-navy-900">
                {language === "hi" && booking.serviceNameHi
                  ? booking.serviceNameHi
                  : booking.serviceName}
              </h1>
              <p className="text-xs text-text-secondary">
                {t("Created on: ", "दर्ज तिथि: ")}
                <span className="font-semibold text-navy-900">
                  {booking.createdAt ? formatDate(booking.createdAt) : booking.scheduledDate}
                </span>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Badge variant={statusMeta.badgeVariant} size="md">
                {language === "hi" ? statusMeta.labelHi : statusMeta.labelEn}
              </Badge>
            </div>
          </div>

          {/* Quick Action Buttons Bar */}
          <div className="pt-3 border-t border-border/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {/* Track Booking Button */}
              <Link href={`/bookings/${targetRef}/track`}>
                <Button
                  variant="accent"
                  size="sm"
                  className="font-bold text-xs h-9 px-4 rounded-xl gap-1.5 shadow-subtle"
                >
                  <Truck className="h-3.5 w-3.5" />
                  <span>{t("Live Tracking Page", "लाइव ट्रैकिंग पेज")}</span>
                </Button>
              </Link>
            </div>

            <div className="flex items-center gap-2">
              {/* File Complaint / Support */}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowComplaintModal(true)}
                className="text-xs font-semibold h-9 rounded-xl gap-1.5"
              >
                <MessageSquare className="h-3.5 w-3.5 text-accent" />
                <span>{t("Contact Support / Complaint", "सहायता / शिकायत")}</span>
              </Button>

              {/* Cancel Request Button */}
              {!isCancelled && !isTerminal && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowCancelModal(true)}
                  className="text-xs text-red-600 hover:text-red-700 hover:bg-red-50 h-9 rounded-xl gap-1"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>{t("Cancel Booking", "रद्द करें")}</span>
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Main Content Two-Column Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column (8 cols): Appointment, Customer, Work Details, Quotation */}
          <div className="lg:col-span-8 space-y-6">
            {/* Section B & C: Appointment & Customer Info */}
            <div className="rounded-2xl border border-border bg-white p-6 shadow-subtle space-y-5">
              <h2 className="text-sm font-bold uppercase tracking-wider text-text-muted">
                {t("APPOINTMENT & LOCATION DETAILS", "समय व सेवा स्थल विवरण")}
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                {/* Appointment Schedule */}
                <div className="p-4 rounded-xl bg-surface-secondary border border-border space-y-2">
                  <span className="text-[10px] uppercase font-bold text-text-muted block">
                    {t("Scheduled Visit", "नियत समय")}
                  </span>
                  <div className="flex items-start gap-2">
                    <Calendar className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-navy-900">{booking.scheduledDate}</div>
                      <div className="text-text-secondary">{booking.scheduledTimeSlot}</div>
                    </div>
                  </div>
                  <div className="text-[10px] text-text-muted pt-1">
                    {t(
                      "Pro confirms arrival by telephone before departure.",
                      "कारीगर रवानगी से पूर्व कॉल द्वारा पुष्टि करेगा।"
                    )}
                  </div>
                </div>

                {/* Customer Contact & Address */}
                <div className="p-4 rounded-xl bg-surface-secondary border border-border space-y-2">
                  <span className="text-[10px] uppercase font-bold text-text-muted block">
                    {t("Customer & Address", "ग्राहक एवं पता")}
                  </span>
                  <div className="flex items-start gap-2">
                    <User className="h-4 w-4 text-navy-700 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-navy-900">{booking.customerName}</div>
                      <div className="font-mono text-text-muted text-[11px]">
                        {maskPhone(booking.customerPhone)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-start gap-2 pt-1 border-t border-border/60">
                    <MapPin className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                    <div className="text-text-secondary leading-snug">
                      {booking.address.line1 ||
                        `${booking.address.houseNo || ""}, ${booking.address.street || ""}`}
                      , {booking.address.area}, {booking.address.city || "Lucknow"} – {booking.address.pincode}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Section D: Work Details & Attached Photos */}
            <div className="rounded-2xl border border-border bg-white p-6 shadow-subtle space-y-4">
              <h2 className="text-sm font-bold uppercase tracking-wider text-text-muted">
                {t("WORK SPECIFICATION & PHOTOS", "कार्य विवरण एवं फोटो")}
              </h2>

              <div className="space-y-3 text-xs">
                {booking.problemDescription && (
                  <div className="p-3.5 rounded-xl bg-surface-secondary border border-border">
                    <span className="font-bold text-navy-900 block mb-1">
                      {t("Reported Problem:", "दर्ज समस्या:")}
                    </span>
                    <p className="text-text-secondary leading-relaxed">
                      {booking.problemDescription}
                    </p>
                  </div>
                )}

                {booking.additionalInstructions && (
                  <div className="p-3.5 rounded-xl bg-surface-secondary border border-border">
                    <span className="font-bold text-navy-900 block mb-1">
                      {t("Additional Instructions / Landmarks:", "अतिरिक्त निर्देश / लैंडमार्क:")}
                    </span>
                    <p className="text-text-secondary leading-relaxed">
                      {booking.additionalInstructions}
                    </p>
                  </div>
                )}

                {/* Uploaded Job Photos */}
                {photos.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    <span className="font-bold text-navy-900 flex items-center gap-1.5">
                      <Camera className="h-4 w-4 text-accent" />
                      <span>{t("Customer Uploaded Photos", "अपलोड की गई फोटो")} ({photos.length})</span>
                    </span>
                    <div className="flex flex-wrap gap-2.5">
                      {photos.map((p) => (
                        <div
                          key={p.id}
                          className="relative h-20 w-20 rounded-xl overflow-hidden border border-border bg-slate-100 shadow-2xs group"
                        >
                          <img
                            src={p.url}
                            alt={p.name}
                            className="h-full w-full object-cover group-hover:scale-105 transition"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-text-muted italic">
                    {t("No job photos attached during booking.", "बुकिंग के समय कोई फोटो संलग्न नहीं की गई।")}
                  </div>
                )}
              </div>
            </div>

            {/* Section E: Quotation Card (if inspection service or quotation exists) */}
            {booking.quotation && (
              <QuotationCard
                booking={booking}
                onDecisionApplied={(updated) => setBooking(updated)}
              />
            )}

            {/* Section F: Assigned Provider */}
            <ProviderAssignmentCard booking={booking} />
          </div>

          {/* Right Column (4 cols): Sticky Status Timeline & Pricing Breakdown */}
          <div className="lg:col-span-4 sticky top-20 space-y-6">
            {/* Status Timeline Card */}
            <div className="rounded-2xl border border-border bg-white p-5 sm:p-6 shadow-subtle space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-border">
                <span className="text-xs font-bold uppercase tracking-wider text-text-muted">
                  {t("JOB STATUS TIMELINE", "सेवा प्रगति")}
                </span>
                <span className="text-[10px] text-accent font-semibold bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
                  {t("Live Demo", "लाइव डेमो")}
                </span>
              </div>

              <BookingTimeline booking={booking} />
            </div>

            {/* Pricing Summary Card */}
            <div className="rounded-2xl border border-border bg-white p-5 sm:p-6 shadow-subtle space-y-4">
              <span className="text-xs font-bold uppercase tracking-wider text-text-muted block pb-2 border-b border-border">
                {t("INVOICE & CHARGES", "बिल एवं दर सारांश")}
              </span>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between items-center text-text-secondary">
                  <span>{t("Base Service Rate", "मानक सेवा दर")}</span>
                  <span className="font-semibold text-navy-900">
                    {isQuote
                      ? t("Inspection Quote", "निरीक्षण उपरांत")
                      : formatCurrency(booking.baseAmount)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-text-secondary">
                  <span>{t("Platform Protection Fee (Demo)", "सुरक्षा शुल्क (डेमो)")}</span>
                  <span className="font-semibold text-navy-900">
                    {isQuote ? "₹0" : `₹${booking.platformFee ?? PRICING_CONFIG.DEMO_PLATFORM_FEE}`}
                  </span>
                </div>
                <p className="text-[10px] text-text-muted italic">
                  {t(PRICING_CONFIG.DISCLAIMER_EN, PRICING_CONFIG.DISCLAIMER_HI)}
                </p>

                {booking.quotation && booking.quotation.status === "APPROVED" && (
                  <div className="flex justify-between items-center text-emerald-800 font-semibold pt-1 border-t border-border/60">
                    <span>{t("Approved Inspection Quote", "स्वीकृत कोटेशन")}</span>
                    <span>{formatCurrency(booking.quotation.totalAmount)}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-border flex justify-between items-center text-sm font-black text-navy-900">
                  <span>{t("Total Amount Payable", "कुल देय राशि")}</span>
                  <span className="text-accent text-base">
                    {isQuote && (!booking.quotation || booking.quotation.status !== "APPROVED")
                      ? t("After Inspection", "निरीक्षण उपरांत")
                      : formatCurrency(booking.totalAmount)}
                  </span>
                </div>
              </div>

              <div className="pt-2 border-t border-border text-[11px] text-text-muted">
                {booking.paymentStatus === "PAID" ? (
                  <span className="text-emerald-700 font-semibold flex items-center gap-1">
                    <Check className="h-3.5 w-3.5 stroke-[3]" />
                    <span>{t("Paid via UPI/Cash to technician", "UPI/नकद भुगतान संपन्न")}</span>
                  </span>
                ) : (
                  <span>
                    {t(
                      "Pay direct to pro via UPI or cash upon satisfactory job completion.",
                      "कार्य संतोषजनक पूर्ण होने पर सीधे कारीगर को UPI अथवा नकद भुगतान करें।"
                    )}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Cancellation Modal */}
      {showCancelModal && (
        <CancelBookingModal
          booking={booking}
          isOpen={showCancelModal}
          onClose={() => setShowCancelModal(false)}
          onCancelled={(updated) => setBooking(updated)}
        />
      )}

      {/* Complaint / Support Modal */}
      {showComplaintModal && (
        <ComplaintModal
          booking={booking}
          isOpen={showComplaintModal}
          onClose={() => setShowComplaintModal(false)}
          onComplaintSubmitted={(complaint) => {
            const current = getDemoBookingByReference(targetRef);
            if (current) setBooking(current);
          }}
        />
      )}
    </div>
  );
}
