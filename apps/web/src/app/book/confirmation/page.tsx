"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  Calendar,
  Clock,
  MapPin,
  User,
  Phone,
  KeyRound,
  ShieldCheck,
  ArrowRight,
  Home,
  Copy,
  Check,
  AlertCircle,
  FileQuestion,
  Sparkles,
  Camera,
  Info,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { getDemoBookingByReference, getPhotosFromIndexedDB, DemoBookingPhoto } from "@/lib/storage";
import { PRICING_CONFIG } from "@/lib/constants";
import { Booking } from "@/types";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";

function BookingConfirmationContent() {
  const searchParams = useSearchParams();
  const { t, language } = useLanguage();

  const refParam = searchParams.get("ref") || searchParams.get("code") || "";
  const [booking, setBooking] = useState<Booking | null>(null);
  const [photos, setPhotos] = useState<DemoBookingPhoto[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isCopied, setIsCopied] = useState(false);

  useEffect(() => {
    if (refParam) {
      const found = getDemoBookingByReference(refParam);
      if (found) {
        setBooking(found);
        getPhotosFromIndexedDB(found.bookingReference || found.bookingCode).then((storedPhotos) => {
          if (storedPhotos && storedPhotos.length > 0) {
            setPhotos(storedPhotos);
          }
        });
      }
    }
    setHasLoaded(true);
  }, [refParam]);

  const handleCopyRef = () => {
    const code = booking?.bookingReference || booking?.bookingCode || refParam;
    if (code && typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(code);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    }
  };

  // 1. Loading State
  if (!hasLoaded) {
    return (
      <div className="min-h-screen bg-surface-secondary flex items-center justify-center p-6 text-xs text-text-muted">
        {t("Verifying demo booking reference...", "बुकिंग संदर्भ की जांच हो रही है...")}
      </div>
    );
  }

  // 2. Invalid / Not-Found State (Strictly addresses Issue 5)
  if (!booking) {
    return (
      <div className="min-h-screen bg-surface-secondary py-14 sm:py-20">
        <div className="mx-auto max-w-lg px-4 sm:px-6 text-center space-y-6">
          <div className="rounded-2xl border border-border bg-white p-8 shadow-subtle space-y-5 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600 border border-amber-200">
              <FileQuestion className="h-7 w-7" />
            </div>

            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
                <AlertCircle className="h-3.5 w-3.5" />
                <span>{t("Reference Not Found", "संदर्भ कोड नहीं मिला")}</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-navy-900">
                {t("Booking Not Found in Demo Storage", "डेमो स्टोरेज में बुकिंग नहीं मिली")}
              </h1>
              <p className="text-xs text-text-secondary leading-relaxed max-w-sm mx-auto">
                {refParam ? (
                  <>
                    {t(
                      `We could not find an active demo booking matching reference ID `,
                      `संदर्भ कोड `
                    )}
                    <span className="font-mono font-bold text-navy-900">&ldquo;{refParam}&rdquo;</span>
                    {t(
                      `. It may have expired or was submitted in another browser session.`,
                      ` के लिए कोई बुकिंग नहीं मिली। यह समाप्त हो गई होगी या किसी अन्य ब्राउज़र में बनाई गई होगी।`
                    )}
                  </>
                ) : (
                  t(
                    "No booking reference was provided in the URL query string.",
                    "URL में कोई बुकिंग संदर्भ कोड उपलब्ध नहीं कराया गया है।"
                  )
                )}
              </p>
            </div>

            <div className="pt-3 flex flex-col sm:flex-row gap-3">
              <Link href="/bookings" className="flex-1">
                <Button
                  variant="default"
                  size="md"
                  className="w-full font-bold text-xs h-10 justify-center rounded-xl"
                >
                  <span>{t("View Saved Bookings", "सहेजी गई बुकिंग्स देखें")}</span>
                  <ArrowRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              </Link>

              <Link href="/services" className="flex-1">
                <Button
                  variant="outline"
                  size="md"
                  className="w-full font-semibold text-xs h-10 justify-center rounded-xl"
                >
                  <Sparkles className="h-3.5 w-3.5 mr-1" />
                  <span>{t("Browse Services", "सेवाएं देखें")}</span>
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 3. Valid Booking Confirmation State
  const displayRef = booking.bookingReference || booking.bookingCode || "KC-LKO-00000";
  const displayServiceName =
    language === "hi" && booking.serviceNameHi
      ? booking.serviceNameHi
      : booking.serviceName;
  const displayCategory = booking.category || "Home Service";
  const displayDate = booking.scheduledDate || booking.appointmentDate || "Scheduled Date";
  const displayTime = booking.scheduledTimeSlot || booking.appointmentTime || "Standard Slot";
  const displayCustomerName = booking.customerName;
  const displayCustomerPhone = booking.customerPhone;
  const displayAddressLine =
    booking.address.line1 ||
    `${booking.address.houseNo || ""}, ${booking.address.street || ""}`;
  const displayArea = booking.address.area;
  const displayPincode = booking.address.pincode;
  const displayCity = booking.address.city || "Lucknow";
  const displayState = booking.address.state || "Uttar Pradesh";
  const isQuote = booking.pricingType === "QUOTE";
  const displayBase = booking.baseAmount;
  const displayFee = booking.platformFee ?? PRICING_CONFIG.DEMO_PLATFORM_FEE;
  const displayTotal = booking.totalAmount;
  const startOtp = booking.otpStart || "4829";
  const endOtp = booking.otpEnd || "7153";

  return (
    <div className="min-h-screen bg-surface-secondary py-10 sm:py-14">
      <div className="mx-auto max-w-2xl px-4 sm:px-6 space-y-6">
        {/* Main Success Card */}
        <div className="rounded-2xl border border-border bg-white p-6 sm:p-8 shadow-subtle space-y-6 text-center">
          {/* Animated Green Badge */}
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 border border-emerald-200 shadow-sm">
            <CheckCircle2 className="h-9 w-9" />
          </div>

          {/* Heading */}
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold tracking-wide">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              {t("Booking Request Submitted", "बुकिंग अनुरोध सफलतापूर्वक दर्ज")}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight">
              {t("Thank You! Your Booking is Placed", "धन्यवाद! आपकी बुकिंग दर्ज कर ली गई है")}
            </h1>
            <p className="text-xs sm:text-sm text-text-secondary max-w-md mx-auto">
              {t(
                "A verified technician in your Lucknow locality is being matched. We will notify you once accepted.",
                "आपके लखनऊ क्षेत्र में सत्यापित तकनीशियन को असाइन किया जा रहा है। स्वीकार होने पर आपको सूचना मिलेगी।"
              )}
            </p>
          </div>

          {/* Booking Reference Pill with Copy */}
          <div className="inline-flex items-center gap-3 bg-surface-secondary border border-border px-4 py-2.5 rounded-xl max-w-full">
            <div className="text-left">
              <span className="text-[10px] uppercase font-bold text-text-muted block">
                {t("Booking Reference ID", "बुकिंग संदर्भ कोड")}
              </span>
              <span className="font-mono text-sm sm:text-base font-extrabold text-navy-900 tracking-wider">
                {displayRef}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopyRef}
              className="p-1.5 text-text-muted hover:text-navy-900 hover:bg-white rounded-lg transition-colors border border-transparent hover:border-border"
              title={t("Copy Reference ID", "कोड कॉपी करें")}
            >
              {isCopied ? (
                <Check className="h-4 w-4 text-success" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </button>
          </div>

          {/* Current Status Pill */}
          <div className="flex items-center justify-center gap-2">
            <span className="text-xs text-text-muted">{t("Current Status:", "वर्तमान स्थिति:")}</span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              {t("Requested (Under Review)", "अनुरोध प्राप्त (समीक्षाधीन)")}
            </span>
          </div>

          {/* Detailed Summary Box */}
          <div className="rounded-xl bg-surface-secondary p-4 sm:p-5 border border-border text-left space-y-4 text-xs">
            {/* Service & Category */}
            <div className="flex justify-between items-start pb-3 border-b border-border/80">
              <div>
                <span className="text-[11px] text-text-muted uppercase font-bold block">
                  {displayCategory}
                </span>
                <span className="text-sm font-bold text-navy-900">{displayServiceName}</span>
              </div>
              <span className="px-2 py-0.5 rounded bg-white text-navy-900 font-bold border border-border text-[11px]">
                {isQuote ? t("Inspection Quote", "निरीक्षण उपरांत") : t("Standard Fixed Rate", "मानक दर")}
              </span>
            </div>

            {/* Appointment Slot */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-border/80">
              <div className="flex items-start gap-2">
                <Calendar className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                <div>
                  <div className="text-text-muted">{t("Date", "तारीख")}</div>
                  <div className="font-bold text-navy-900">{displayDate}</div>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Clock className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                <div>
                  <div className="text-text-muted">{t("Time Slot", "समय स्लॉट")}</div>
                  <div className="font-bold text-navy-900">{displayTime}</div>
                </div>
              </div>
            </div>

            {/* Customer & Address Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-border/80">
              <div className="flex items-start gap-2">
                <User className="h-4 w-4 text-navy-700 shrink-0 mt-0.5" />
                <div>
                  <div className="text-text-muted">{t("Customer", "ग्राहक")}</div>
                  <div className="font-semibold text-navy-900">{displayCustomerName}</div>
                  <div className="text-[11px] text-text-muted">{displayCustomerPhone}</div>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <MapPin className="h-4 w-4 text-navy-700 shrink-0 mt-0.5" />
                <div>
                  <div className="text-text-muted">{t("Service Address", "सेवा पता")}</div>
                  <div className="font-semibold text-navy-900 leading-snug">
                    {displayAddressLine}, {displayArea}
                  </div>
                  <div className="text-[11px] text-text-muted">
                    {displayCity}, {displayState} – {displayPincode}
                  </div>
                </div>
              </div>
            </div>

            {/* Uploaded Job Photos (Loaded safely from IndexedDB) */}
            {photos.length > 0 && (
              <div className="pt-2 pb-3 border-b border-border/80 space-y-2">
                <div className="flex items-center gap-1.5 text-text-muted font-bold uppercase tracking-wider text-[10px]">
                  <Camera className="h-3.5 w-3.5 text-accent" />
                  <span>{t("Uploaded Job Photos", "अपलोड की गई फोटो")} ({photos.length})</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {photos.map((p) => (
                    <div
                      key={p.id}
                      className="relative h-14 w-14 rounded-lg overflow-hidden border border-border bg-white shadow-2xs"
                    >
                      <img
                        src={p.url}
                        alt={p.name}
                        className="h-full w-full object-cover"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Pricing Breakdown with Configurable Platform Fee */}
            <div className="space-y-1.5 pt-1">
              <div className="flex justify-between text-text-secondary">
                <span>{t("Service Base Rate", "मानक सेवा दर")}</span>
                <span className="font-semibold text-navy-900">
                  {isQuote ? t("Quote on inspection", "निरीक्षण उपरांत") : formatCurrency(displayBase)}
                </span>
              </div>
              <div className="flex justify-between text-text-secondary">
                <span>{t("Platform Protection Fee (Demo Rate)", "सुरक्षा शुल्क (डेमो दर)")}</span>
                <span className="font-semibold text-navy-900">
                  {isQuote ? "₹0" : formatCurrency(displayFee)}
                </span>
              </div>
              <p className="text-[10px] text-text-muted italic">
                {t(PRICING_CONFIG.DISCLAIMER_EN, PRICING_CONFIG.DISCLAIMER_HI)}
              </p>
              <div className="pt-2 border-t border-border flex justify-between items-center text-sm font-extrabold text-navy-900">
                <span>{t("Total Amount Payable", "कुल देय राशि")}</span>
                <span className="text-accent text-base">
                  {isQuote ? t("After Inspection", "निरीक्षण उपरांत") : formatCurrency(displayTotal)}
                </span>
              </div>
              <p className="text-[11px] text-text-muted italic pt-1">
                {t(
                  "Zero advance required. Pay only after work completion via UPI or Cash directly to the technician.",
                  "कोई अग्रिम भुगतान नहीं। कार्य पूर्ण होने पर ही UPI अथवा नकद भुगतान करें।"
                )}
              </p>
            </div>
          </div>

          {/* SIMULATED DEMO OTP HANDSHAKE (Strictly addresses Issue 1) */}
          <div className="rounded-xl border-2 border-dashed border-orange-200 bg-orange-50/40 p-4 text-left space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-navy-900">
              <KeyRound className="h-4 w-4 text-accent" />
              <span>
                {t(
                  "Simulated Demonstration OTPs (Sample Codes)",
                  "सांकेतिक डेमो OTP (प्रदर्शनी कोड्स)"
                )}
              </span>
            </div>

            <p className="text-[11px] text-text-secondary leading-relaxed">
              {t(
                "These 4-digit codes are illustrative demonstration values showing how KaamConnect's two-step handshake works. In live operations, unique dynamic OTPs are generated and sent privately via SMS/WhatsApp.",
                "ये 4-अंकीय कोड केवल प्रदर्शन हेतु हैं जो कामकनेक्ट की दोहरी OTP प्रणाली को दर्शाते हैं। वास्तविक संचालन में सुरक्षित OTP सीधे आपके मोबाइल पर SMS द्वारा प्राप्त होंगे।"
              )}
            </p>

            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="rounded-lg bg-white p-3 border border-orange-200/80 shadow-xs">
                <span className="text-[10px] text-text-muted block uppercase font-bold">
                  {t("Demo Start OTP (Sample)", "डेमो स्टार्ट OTP (सैंपल)")}
                </span>
                <span className="text-xl font-mono font-black text-navy-900 tracking-widest">{startOtp}</span>
                <span className="text-[10px] text-text-muted block mt-0.5">
                  {t("For pro arrival simulation", "कारीगर आगमन सिमुलेशन")}
                </span>
              </div>

              <div className="rounded-lg bg-white p-3 border border-emerald-200 shadow-xs">
                <span className="text-[10px] text-text-muted block uppercase font-bold">
                  {t("Demo Completion OTP (Sample)", "डेमो कम्प्लीशन OTP (सैंपल)")}
                </span>
                <span className="text-xl font-mono font-black text-emerald-700 tracking-widest">{endOtp}</span>
                <span className="text-[10px] text-emerald-700 font-semibold block mt-0.5">
                  {t("For work satisfaction test", "संतुष्टि परीक्षण हेतु")}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-navy-900 font-medium leading-relaxed bg-white/70 p-2 rounded border border-orange-100 flex items-start gap-1.5">
              <Info className="h-3.5 w-3.5 text-accent shrink-0 mt-0.5" />
              <span>
                {t(
                  "Workflow Rule: In commercial operations, customers never share completion OTP before inspecting the completed work.",
                  "कार्यप्रणाली नियम: वाणिज्यिक कार्य में ग्राहक काम की पूरी जांच के बाद ही कम्प्लीशन OTP साझा करते हैं।"
                )}
              </span>
            </p>
          </div>

          {/* Demo Mode Notice Box */}
          <div className="rounded-xl bg-blue-50/80 border border-blue-200 p-4 text-left flex items-start gap-3 text-xs text-blue-900">
            <AlertCircle className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">
                {t("Demonstration Mode Active", "डेमो मोड सक्रिय")}
              </div>
              <p className="text-blue-800 leading-relaxed text-[11px]">
                {t(
                  "This is a frontend demonstration. No live service provider has been dispatched. Your booking has been saved to your browser's local demo storage so you can review booking tracking and history.",
                  "यह केवल फ्रंटएंड डिमॉन्स्ट्रेशन है। कोई वास्तविक कारीगर असाइन नहीं हुआ है। आपकी बुकिंग ब्राउज़र लोकल स्टोरेज में सुरक्षित रखी गई है ताकि आप ट्रैकिंग का परीक्षण कर सकें।"
                )}
              </p>
            </div>
          </div>

          {/* Action Navigation Buttons */}
          <div className="pt-2 flex flex-col sm:flex-row gap-3">
            <Link href="/bookings" className="flex-1">
              <Button
                variant="accent"
                size="lg"
                className="w-full font-bold text-sm h-11 justify-center rounded-xl"
              >
                <span>{t("View My Bookings", "मेरी बुकिंग्स देखें")}</span>
                <ArrowRight className="h-4 w-4 ml-1.5" />
              </Button>
            </Link>

            <Link href="/" className="flex-1">
              <Button
                variant="outline"
                size="lg"
                className="w-full font-semibold text-sm h-11 justify-center rounded-xl"
              >
                <Home className="h-4 w-4 mr-1.5" />
                <span>{t("Back to Home", "होमपेज पर जाएं")}</span>
              </Button>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function BookingConfirmationPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-surface-secondary flex items-center justify-center p-6 text-sm text-text-muted">
          Loading booking confirmation...
        </div>
      }
    >
      <BookingConfirmationContent />
    </Suspense>
  );
}
