"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Truck,
  MapPin,
  Clock,
  ShieldCheck,
  PhoneCall,
  Navigation,
  Compass,
  FileQuestion,
  Info,
  CheckCircle2,
  AlertTriangle,
  User,
  Star,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { getDemoBookingByReference } from "@/lib/storage";
import { Booking } from "@/types";
import { getStatusConfig } from "@/lib/statusConfig";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { BookingTimeline } from "@/components/booking/BookingTimeline";

export default function TrackBookingPage() {
  const params = useParams();
  const rawId = params?.id as string;
  const { t, language } = useLanguage();

  const [booking, setBooking] = useState<Booking | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);

  useEffect(() => {
    if (rawId) {
      const found = getDemoBookingByReference(rawId);
      if (found) {
        setBooking(found);
      }
    }
    setHasLoaded(true);
  }, [rawId]);

  if (!hasLoaded) {
    return (
      <div className="min-h-screen bg-surface-secondary flex items-center justify-center p-6 text-xs text-text-muted">
        {t("Loading live tracking view...", "लाइव ट्रैकिंग लोड हो रही है...")}
      </div>
    );
  }

  if (!booking) {
    return (
      <div className="min-h-screen bg-surface-secondary py-14 sm:py-20">
        <div className="mx-auto max-w-lg px-4 text-center space-y-6">
          <div className="rounded-2xl border border-border bg-white p-8 shadow-subtle space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600 border border-amber-200">
              <FileQuestion className="h-7 w-7" />
            </div>
            <div className="space-y-1">
              <h1 className="text-xl font-bold text-navy-900">
                {t("Tracking Record Not Found", "ट्रैकिंग रिकॉर्ड नहीं मिला")}
              </h1>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t(
                  `No active demo booking found for "${rawId}".`,
                  `संदर्भ कोड "${rawId}" के लिए कोई बुकिंग नहीं मिली।`
                )}
              </p>
            </div>
            <Link href="/bookings">
              <Button variant="default" size="sm" className="font-bold text-xs">
                {t("Back to My Bookings", "मेरी बुकिंग्स पर जाएं")}
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const targetRef = booking.bookingReference || booking.bookingCode || booking.id;
  const statusMeta = getStatusConfig(booking.status);
  const hasProvider = Boolean(booking.providerName);
  const isOnTheWay = booking.status === "ON_THE_WAY";
  const isInProgress = booking.status === "IN_PROGRESS" || booking.status === "WORK_STARTED";
  const isCompleted = booking.status === "COMPLETED" || booking.status === "PAID" || booking.status === "SETTLED";

  return (
    <div className="min-h-screen bg-surface-secondary py-8 sm:py-12">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Top Breadcrumb */}
        <div className="flex items-center justify-between">
          <Link
            href={`/bookings/${targetRef}`}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-text-secondary hover:text-navy-900 transition"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t("Back to Booking Details", "बुकिंग विवरण पर वापस जाएं")}</span>
          </Link>

          <span className="font-mono text-xs font-bold text-navy-900 bg-white px-3 py-1 rounded-xl border border-border">
            {targetRef}
          </span>
        </div>

        {/* Section A: Tracking Header */}
        <div className="rounded-2xl border border-border bg-white p-6 shadow-subtle space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <span className="text-[10px] uppercase font-bold text-text-muted">
                {t("LIVE DISPATCH STATUS", "डिस्पैच स्थिति")}
              </span>
              <h1 className="text-xl sm:text-2xl font-extrabold text-navy-900">
                {language === "hi" && booking.serviceNameHi
                  ? booking.serviceNameHi
                  : booking.serviceName}
              </h1>
              <p className="text-xs text-text-secondary">
                {t("Scheduled: ", "नियत समय: ")}
                <span className="font-semibold text-navy-900">
                  {booking.scheduledDate} • {booking.scheduledTimeSlot}
                </span>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Badge variant={statusMeta.badgeVariant} size="md">
                {language === "hi" ? statusMeta.labelHi : statusMeta.labelEn}
              </Badge>
            </div>
          </div>
        </div>

        {/* Grid: Map Area + ETA on left, Timeline & Pro info on right */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column (7 cols): Map Area & Arrival ETA */}
          <div className="lg:col-span-7 space-y-6">
            {/* Section B: Styled Vector Map Area */}
            <div className="rounded-2xl border border-border bg-white overflow-hidden shadow-subtle relative">
              {/* Map Banner Header */}
              <div className="bg-navy-900 text-white px-4 py-2.5 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <Navigation className="h-3.5 w-3.5 text-accent animate-spin" />
                  <span className="font-bold">
                    {t("Lucknow Dispatch Corridor", "लखनऊ डिस्पैच कॉरिडोर")}
                  </span>
                </div>
                {/* Visible DEMO TRACKING Label */}
                <span className="bg-orange-500/20 text-orange-200 border border-orange-400/40 text-[10px] font-bold px-2 py-0.5 rounded">
                  DEMO TRACKING (Simulated UI)
                </span>
              </div>

              {/* Vector Graphic Map Canvas */}
              <div className="relative h-72 sm:h-80 w-full bg-slate-100 flex items-center justify-center overflow-hidden">
                {/* Abstract Road Grid (SVG) */}
                <svg
                  className="absolute inset-0 h-full w-full opacity-40"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 500 320"
                  preserveAspectRatio="xMidYMid slice"
                >
                  <defs>
                    <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
                      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#CBD5E1" strokeWidth="1" />
                    </pattern>
                  </defs>
                  <rect width="100%" height="100%" fill="url(#grid)" />

                  {/* Gomti River illustration */}
                  <path
                    d="M 0 160 Q 150 120 280 200 T 500 180"
                    fill="none"
                    stroke="#93C5FD"
                    strokeWidth="18"
                    strokeLinecap="round"
                    opacity="0.6"
                  />

                  {/* Arterial Roads */}
                  <path d="M 50 0 L 180 320" fill="none" stroke="#E2E8F0" strokeWidth="8" />
                  <path d="M 0 240 L 500 80" fill="none" stroke="#E2E8F0" strokeWidth="10" />
                  <path d="M 0 110 L 500 220" fill="none" stroke="#CBD5E1" strokeWidth="6" />

                  {/* Transit Route between Pro and Home */}
                  {hasProvider && (
                    <path
                      d="M 120 210 Q 220 180 360 130"
                      fill="none"
                      stroke="#F36B21"
                      strokeWidth="3.5"
                      strokeDasharray="6 6"
                    />
                  )}
                </svg>

                {/* Landmark Labels in Lucknow */}
                <span className="absolute top-10 left-12 text-[10px] font-bold text-slate-400 select-none">
                  Hazratganj
                </span>
                <span className="absolute bottom-12 left-16 text-[10px] font-bold text-slate-400 select-none">
                  Alambagh
                </span>
                <span className="absolute top-8 right-16 text-[10px] font-bold text-slate-400 select-none">
                  Indira Nagar
                </span>
                <span className="absolute bottom-8 right-14 text-[10px] font-bold text-slate-400 select-none">
                  Gomti Nagar Extension
                </span>

                {/* Destination Home Marker */}
                <div className="absolute top-[38%] right-[24%] flex flex-col items-center z-10">
                  <div className="relative flex items-center justify-center h-9 w-9 rounded-full bg-navy-900 text-white shadow-floating ring-4 ring-navy-900/20">
                    <MapPin className="h-5 w-5 text-accent" />
                  </div>
                  <span className="mt-1 text-[10px] font-extrabold bg-navy-900 text-white px-2 py-0.5 rounded shadow-sm">
                    {booking.address.area || "Service Destination"}
                  </span>
                </div>

                {/* Provider Marker (Shown only when assigned) */}
                {hasProvider ? (
                  <div className="absolute top-[60%] left-[22%] flex flex-col items-center z-10 animate-bounce">
                    <div className="relative flex items-center justify-center h-9 w-9 rounded-full bg-accent text-white shadow-floating ring-4 ring-orange-500/20">
                      <Truck className="h-5 w-5" />
                    </div>
                    <span className="mt-1 text-[10px] font-extrabold bg-white text-navy-900 border border-border px-2 py-0.5 rounded shadow-sm">
                      {booking.providerName}
                    </span>
                  </div>
                ) : (
                  <div className="absolute inset-x-8 bottom-6 z-10 bg-white/90 backdrop-blur-xs border border-border rounded-xl p-3 text-center text-xs text-text-secondary">
                    {t(
                      "Provider marker will appear once a technician is assigned to this corridor.",
                      "कारीगर असाइन होते ही इस कॉरिडोर पर लाइव मार्कर दिखाई देगा।"
                    )}
                  </div>
                )}
              </div>

              {/* Map Footer Disclaimer */}
              <div className="p-3 bg-surface-secondary border-t border-border text-[11px] text-text-muted flex items-start gap-2">
                <Info className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  {t(
                    "Simulated Vector Tracking: Real GPS telemetry is disabled in this frontend demonstration. Live driver telemetry and turn-by-turn tracking will be enabled in Phase 3.",
                    "सांकेतिक ट्रैकिंग: इस फ्रंटएंड डेमो में वास्तविक GPS कनेक्टेड नहीं है। फेज 3 में बैकएंड इंटीग्रेशन पर लाइव ड्राइवर लोकेशन उपलब्ध होगी।"
                  )}
                </p>
              </div>
            </div>

            {/* Section D: Arrival & ETA Information */}
            <div className="rounded-2xl border border-border bg-white p-5 shadow-subtle space-y-3">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <span className="text-[10px] uppercase font-bold text-text-muted">
                    {t("DISPATCH TIMING", "आगमन अनुमान")}
                  </span>
                  <div className="text-base font-extrabold text-navy-900">
                    {hasProvider ? (
                      isOnTheWay ? (
                        <span className="text-accent">~25 {t("Mins (Estimated Arrival)", "मिनट (अनुमानित आगमन)")}</span>
                      ) : isInProgress ? (
                        <span className="text-emerald-700">{t("Pro Arrived & Working", "कारीगर उपस्थित")}</span>
                      ) : isCompleted ? (
                        <span className="text-emerald-700">{t("Job Completed", "कार्य संपन्न")}</span>
                      ) : (
                        <span>{t("Scheduled Window", "तय समय")}: {booking.scheduledTimeSlot}</span>
                      )
                    ) : (
                      <span>{t("Pending Assignment", "असाइनमेंट शेष")}</span>
                    )}
                  </div>
                </div>

                <div className="h-10 w-10 rounded-full bg-surface-secondary border border-border flex items-center justify-center text-accent">
                  <Clock className="h-5 w-5" />
                </div>
              </div>

              <p className="text-[11px] text-text-secondary leading-relaxed pt-1 border-t border-border/80">
                {t(
                  "Arrival windows are coordinated based on technician routing across Lucknow. Technician will call 15 minutes before arrival.",
                  "कारीगर आगमन से 15 मिनट पूर्व आपको फोन करेगा ताकि सही पते पर सुगमता से पहुंचा जा सके।"
                )}
              </p>
            </div>
          </div>

          {/* Right Column (5 cols): Provider Card & Synchronized Timeline */}
          <div className="lg:col-span-5 space-y-6">
            {/* Assigned Provider Profile */}
            <div className="rounded-2xl border border-border bg-white p-5 shadow-subtle space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <span className="text-xs font-bold uppercase tracking-wider text-text-muted">
                  {t("SERVICE PROFESSIONAL", "सेवा पेशेवर")}
                </span>
                <span className="text-[10px] text-accent bg-orange-50 px-2 py-0.5 rounded border border-orange-200 font-semibold">
                  {t("Sample Profile", "सैंपल प्रोफाइल")}
                </span>
              </div>

              {hasProvider ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="relative h-12 w-12 rounded-xl overflow-hidden border border-border bg-slate-100 shrink-0">
                      <img
                        src={
                          booking.providerPhoto ||
                          "https://images.unsplash.com/photo-1540569014015-19a7be504e3a?w=150&auto=format&fit=crop&q=80"
                        }
                        alt={booking.providerName}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="space-y-0.5 text-xs">
                      <div className="font-bold text-navy-900 text-sm">
                        {booking.providerName}
                      </div>
                      <div className="text-[11px] text-text-secondary">
                        {booking.providerExperience || "7+ Years (Lucknow)"}
                      </div>
                      <div className="flex items-center gap-1 font-bold text-amber-600 text-[11px]">
                        <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                        <span>{booking.providerRating || "4.8"} (Sample)</span>
                      </div>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-surface-secondary border border-border text-[11px] text-text-secondary leading-relaxed">
                    {t(
                      "Identity and police background checks verified for in-home service safety.",
                      "घर में सेवा सुरक्षा हेतु पहचान एवं पृष्ठभूमि सत्यापित।"
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 text-center space-y-1">
                  <span className="font-bold block">
                    {t("Awaiting Technician Allocation", "कारीगर आवंटन शेष")}
                  </span>
                  <p className="text-[11px] text-amber-800">
                    {t(
                      "We are dispatching the nearest verified technician in Lucknow.",
                      "निकटतम सत्यापित तकनीशियन को असाइन किया जा रहा है।"
                    )}
                  </p>
                </div>
              )}
            </div>

            {/* Synchronized Job Progress Timeline */}
            <div className="rounded-2xl border border-border bg-white p-5 sm:p-6 shadow-subtle space-y-4">
              <span className="text-xs font-bold uppercase tracking-wider text-text-muted block pb-2 border-b border-border">
                {t("JOB PROGRESSION", "कार्य प्रगति")}
              </span>
              <BookingTimeline booking={booking} compact={true} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
