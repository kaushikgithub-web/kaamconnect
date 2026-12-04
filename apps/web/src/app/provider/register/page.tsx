"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  Phone,
  ShieldCheck,
  ArrowRight,
  CheckCircle2,
  Coins,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { SERVICE_CATEGORIES } from "@/lib/constants";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Logo } from "@/components/common/Logo";

export default function ProviderRegisterStep1() {
  const router = useRouter();
  const { t, language } = useLanguage();

  const [phone, setPhone] = useState("");
  const [selectedTrade, setSelectedTrade] = useState("plumbing");
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSendOtp = (e: React.FormEvent) => {
    e.preventDefault();
    if (phone.length >= 10) {
      setLoading(true);
      setTimeout(() => {
        setLoading(false);
        setOtpSent(true);
      }, 500);
    }
  };

  const handleVerify = (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setTimeout(() => {
      setLoading(false);
      router.push(`/provider/register/personal?phone=${phone}&trade=${selectedTrade}`);
    }, 500);
  };

  return (
    <div className="min-h-screen bg-orange-50/40 py-12 px-4 sm:px-6">
      <div className="mx-auto max-w-xl space-y-6">
        {/* Onboarding Header */}
        <div className="text-center space-y-3 flex flex-col items-center">
          <Logo variant="full" size="md" href="/" />
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-700 bg-brand-100 px-3 py-1 rounded-full border border-brand-200">
            <Briefcase className="h-3.5 w-3.5" />
            <span>{t("Step 1 of 5: Partner Verification", "चरण 1 / 5: कारीगर रजिस्ट्रेशन")}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight">
            {t("Join KaamConnection Partner Network", "कामकनेक्शन पार्टनर से जुड़ें")}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              "Earn ₹25,000 - ₹50,000/month with regular bookings and instant daily payouts.",
              "नियमित कार्य एवं सीधा बैंक भुगतान। शून्य रजिस्ट्रेशन शुल्क।"
            )}
          </p>
        </div>

        {/* Form Card */}
        <div className="rounded-3xl border border-orange-200/80 bg-white p-6 sm:p-8 shadow-floating space-y-6">
          {/* Trade Selection */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-navy-950 block">
              {t("Select Your Primary Skill / Trade", "अपना मुख्य काम / हुनर चुनें")}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {SERVICE_CATEGORIES.map((cat) => (
                <button
                  type="button"
                  key={cat.slug}
                  onClick={() => setSelectedTrade(cat.slug)}
                  className={`flex flex-col items-start p-3 rounded-2xl border text-left transition ${
                    selectedTrade === cat.slug
                      ? "border-brand-500 bg-brand-50 text-brand-900 font-bold shadow-sm"
                      : "border-slate-200 bg-slate-50/50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span className="text-xs">{cat.nameEn}</span>
                  <span className="text-[10px] text-slate-500">{cat.nameHi}</span>
                </button>
              ))}
            </div>
          </div>

          {!otpSent ? (
            <form onSubmit={handleSendOtp} className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {t("Mobile Phone Number (WhatsApp Enabled)", "मोबाइल नंबर (व्हाट्सएप सहित)")}
                </label>
                <div className="flex gap-2">
                  <div className="flex items-center px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-600">
                    +91
                  </div>
                  <Input
                    type="tel"
                    maxLength={10}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                    placeholder="98765 43210"
                    className="text-sm font-semibold tracking-wider"
                    required
                  />
                </div>
              </div>

              <Button
                type="submit"
                variant="accent"
                size="lg"
                className="w-full font-bold rounded-2xl gap-2 shadow-glow"
                isLoading={loading}
                disabled={phone.length < 10}
              >
                <span>{t("Send OTP Verification", "OTP प्राप्त करें")}</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </form>
          ) : (
            <form onSubmit={handleVerify} className="space-y-4">
              <div className="text-center space-y-1">
                <span className="text-xs text-slate-500">
                  {t("OTP sent to mobile:", "OTP भेजा गया:")} +91 {phone}
                </span>
                <button
                  type="button"
                  onClick={() => setOtpSent(false)}
                  className="text-xs text-brand-600 font-bold block mx-auto underline"
                >
                  {t("Change Number", "नंबर बदलें")}
                </button>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5 text-center">
                  {t("Enter 4-Digit Verification Code", "4 अंकों का OTP कोड दर्ज करें")}
                </label>
                <Input
                  type="text"
                  maxLength={4}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                  placeholder="• • • •"
                  className="text-center text-xl font-black tracking-widest"
                  required
                />
              </div>

              <Button
                type="submit"
                variant="secondary"
                size="lg"
                className="w-full font-bold rounded-2xl gap-2 shadow-glow"
                isLoading={loading}
              >
                <span>{t("Verify & Next Step", "सत्यापित कर आगे बढ़ें")}</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </form>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>{t("Already registered?", "पहले से पार्टनर हैं?")}</span>
            <Link href="/login" className="font-bold text-brand-600 hover:underline">
              {t("Partner Login", "पार्टनर लॉगिन")}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
