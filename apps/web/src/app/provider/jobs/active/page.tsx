"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Wrench,
  PhoneCall,
  MapPin,
  KeyRound,
  CheckCircle2,
  Navigation,
  ShieldCheck,
  AlertCircle,
  ArrowRight,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { ProviderNav } from "@/components/provider/ProviderNav";
import { SAMPLE_BOOKINGS } from "@/lib/constants";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";

export default function ProviderActiveJobPage() {
  const router = useRouter();
  const { t } = useLanguage();

  const booking = SAMPLE_BOOKINGS[0];

  const [jobStage, setJobStage] = useState<"EN_ROUTE" | "STARTED" | "COMPLETED">("EN_ROUTE");
  const [startOtp, setStartOtp] = useState("");
  const [endOtp, setEndOtp] = useState("");
  const [otpError, setOtpError] = useState("");

  const handleVerifyStart = (e: React.FormEvent) => {
    e.preventDefault();
    if (startOtp === (booking.otpStart || "4829")) {
      setJobStage("STARTED");
      setOtpError("");
    } else {
      setOtpError(t("Invalid Start OTP. Ask customer for 4-digit start PIN.", "अमान्य स्टार्ट OTP। ग्राहक से सही पिन पूछें।"));
    }
  };

  const handleVerifyEnd = (e: React.FormEvent) => {
    e.preventDefault();
    if (endOtp === (booking.otpEnd || "7153")) {
      setJobStage("COMPLETED");
      setOtpError("");
      setTimeout(() => {
        router.push("/provider/jobs/completed?payout=200");
      }, 1000);
    } else {
      setOtpError(t("Invalid Completion OTP. Ask customer after inspection.", "अमान्य कम्प्लीशन OTP।"));
    }
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <ProviderNav />

      <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex items-center justify-between">
          <div className="space-y-0.5">
            <span className="text-xs font-bold text-brand-700 bg-brand-50 border border-brand-200 px-3 py-0.5 rounded-full">
              {jobStage === "EN_ROUTE"
                ? t("On The Way", "रास्ते में हैं")
                : jobStage === "STARTED"
                ? t("Service In Progress", "कार्य प्रगति पर")
                : t("Job Completed", "कार्य पूर्ण")}
            </span>
            <h1 className="text-2xl font-black text-navy-950 mt-1">
              {booking.serviceName}
            </h1>
          </div>
          <span className="text-xs font-mono font-bold text-slate-500">{booking.bookingCode}</span>
        </div>

        {otpError && (
          <div className="flex items-center gap-2 p-3 rounded-2xl bg-red-50 text-red-700 border border-red-200 text-xs">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{otpError}</span>
          </div>
        )}

        {/* Customer & Destination Card */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <span className="text-xs text-slate-400 font-semibold uppercase">{t("Customer", "ग्राहक")}</span>
              <h3 className="text-base font-bold text-navy-950">{booking.customerName}</h3>
              <p className="text-xs text-slate-500">{booking.address.area}, {booking.address.city}</p>
            </div>

            <div className="flex gap-2">
              <a href={`tel:${booking.customerPhone}`}>
                <Button variant="outline" size="sm" className="font-bold rounded-xl gap-1.5 border-emerald-300 text-emerald-700 hover:bg-emerald-50">
                  <PhoneCall className="h-4 w-4 text-emerald-600" />
                  <span>{t("Call Customer", "कॉल करें")}</span>
                </Button>
              </a>
              <a
                href={`https://maps.google.com/?q=${encodeURIComponent(
                  booking.address.line1 + ", " + booking.address.city
                )}`}
                target="_blank"
                rel="noreferrer"
              >
                <Button variant="default" size="sm" className="font-bold rounded-xl gap-1.5">
                  <Navigation className="h-4 w-4" />
                  <span>{t("Navigate GPS", "गूगल मैप्स")}</span>
                </Button>
              </a>
            </div>
          </div>

          <div className="space-y-1 text-xs">
            <span className="text-slate-400 font-semibold">{t("Full Address", "पूरा पता")}:</span>
            <p className="font-medium text-navy-950">{booking.address.line1}, {booking.address.area}</p>
            {booking.address.landmark && (
              <p className="text-slate-500">Landmark: {booking.address.landmark}</p>
            )}
          </div>
        </div>

        {/* Step-by-Step OTP Handshake Action Card */}
        <div className="rounded-3xl border border-brand-200 bg-brand-50/50 p-6 shadow-floating space-y-6">
          <div className="flex items-center gap-2 text-sm font-bold text-navy-950">
            <KeyRound className="h-5 w-5 text-brand-600" />
            <span>{t("Security OTP Handshake Verification", "सुरक्षा OTP सत्यापन")}</span>
          </div>

          {jobStage === "EN_ROUTE" && (
            <div className="space-y-4">
              <p className="text-xs text-slate-700">
                {t(
                  "Have you reached the customer's doorstep? Ask the customer for the 4-digit Start OTP to begin service.",
                  "क्या आप ग्राहक के घर पहुंच गए हैं? काम शुरू करने हेतु ग्राहक से 4 अंकों का स्टार्ट OTP पूछें।"
                )}
              </p>

              <form onSubmit={handleVerifyStart} className="space-y-3">
                <div>
                  <label className="text-xs font-bold text-navy-950 block mb-1">
                    {t("Enter Customer Start OTP", "स्टार्ट OTP दर्ज करें")}
                  </label>
                  <Input
                    type="text"
                    maxLength={4}
                    value={startOtp}
                    onChange={(e) => setStartOtp(e.target.value.replace(/\D/g, ""))}
                    placeholder="e.g. 4829"
                    className="text-center text-xl font-black tracking-widest bg-white"
                    required
                  />
                </div>
                <Button type="submit" variant="secondary" size="lg" className="w-full font-bold rounded-2xl gap-2 shadow-glow">
                  <span>{t("Verify & Start Work", "सत्यापित कर काम शुरू करें")}</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </form>
            </div>
          )}

          {jobStage === "STARTED" && (
            <div className="space-y-4">
              <div className="p-3 bg-emerald-100/60 rounded-2xl text-emerald-900 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>{t("Work is currently in progress. Complete task cleanly.", "कार्य चालू है। सफाई से काम पूरा करें।")}</span>
              </div>

              <form onSubmit={handleVerifyEnd} className="space-y-3">
                <div>
                  <label className="text-xs font-bold text-navy-950 block mb-1">
                    {t("Enter Customer Completion OTP (to finish and claim pay)", "कम्प्लीशन OTP दर्ज करें (भुगतान प्राप्ति हेतु)")}
                  </label>
                  <Input
                    type="text"
                    maxLength={4}
                    value={endOtp}
                    onChange={(e) => setEndOtp(e.target.value.replace(/\D/g, ""))}
                    placeholder="e.g. 7153"
                    className="text-center text-xl font-black tracking-widest bg-white"
                    required
                  />
                </div>
                <Button type="submit" variant="success" size="lg" className="w-full font-bold rounded-2xl gap-2">
                  <span>{t("Finish Job & Credit Payout", "कार्य पूरा कर कमाई पाएं")}</span>
                  <CheckCircle2 className="h-4 w-4" />
                </Button>
              </form>
            </div>
          )}

          {jobStage === "COMPLETED" && (
            <div className="text-center py-6 space-y-2">
              <CheckCircle2 className="h-12 w-12 text-emerald-600 mx-auto animate-bounce" />
              <h3 className="text-lg font-black text-navy-950">
                {t("Job Successfully Completed!", "कार्य सफलतापूर्वक संपन्न!")}
              </h3>
              <p className="text-xs text-slate-500">
                {t("₹200 net earnings credited to your wallet balance.", "₹200 शुद्ध कमाई आपके वॉलेट में जमा कर दी गई है।")}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
