"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Power,
  BellRing,
  Wrench,
  CheckCircle2,
  Wallet,
  Star,
  MapPin,
  TrendingUp,
  Clock,
  ArrowRight,
  ShieldCheck,
  PhoneCall,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { ProviderNav } from "@/components/provider/ProviderNav";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

export default function ProviderDashboardPage() {
  const { t, language } = useLanguage();
  const [isOnline, setIsOnline] = useState(true);

  return (
    <div className="min-h-screen bg-slate-50">
      <ProviderNav />

      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Availability Toggle Hero Card */}
        <div
          className={`rounded-3xl border p-6 transition-all shadow-card ${
            isOnline
              ? "border-emerald-300 bg-gradient-to-r from-emerald-500 to-teal-600 text-white"
              : "border-slate-300 bg-slate-800 text-slate-200"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span
                  className={`h-3 w-3 rounded-full ${
                    isOnline ? "bg-white animate-pulse" : "bg-red-400"
                  }`}
                />
                <h2 className="text-xl font-black">
                  {isOnline
                    ? t("DUTY ACTIVE (Online)", "ड्यूटी चालू (ऑनलाइन)")
                    : t("DUTY OFF (Offline)", "ड्यूटी बंद (ऑफलाइन)")}
                </h2>
              </div>
              <p className="text-xs text-white/90">
                {isOnline
                  ? t(
                      "You are visible to customers within 10 km. Incoming job leads are ringing.",
                      "आप 10 किमी क्षेत्र के ग्राहकों को दिख रहे हैं। नये काम के अलर्ट आ रहे हैं।"
                    )
                  : t(
                      "You are offline. Toggle switch to start receiving job leads.",
                      "आप ऑफलाइन हैं। नये काम पाने के लिए ड्यूटी चालू करें।"
                    )}
              </p>
            </div>

            <button
              onClick={() => setIsOnline(!isOnline)}
              className={`flex items-center gap-2.5 rounded-2xl px-6 py-3 font-black text-xs uppercase tracking-wider transition shadow-lg ${
                isOnline
                  ? "bg-white text-emerald-800 hover:bg-emerald-50"
                  : "bg-emerald-500 text-white hover:bg-emerald-600"
              }`}
            >
              <Power className="h-4 w-4" />
              <span>
                {isOnline
                  ? t("Go Offline", "ड्यूटी बंद करें")
                  : t("Go Online", "ड्यूटी चालू करें")}
              </span>
            </button>
          </div>
        </div>

        {/* Live Incoming Lead Alert Pill */}
        {isOnline && (
          <div className="rounded-3xl border-2 border-brand-500 bg-brand-50/70 p-5 shadow-floating flex flex-col sm:flex-row items-center justify-between gap-4 animate-in fade-in">
            <div className="flex items-center gap-3.5">
              <div className="h-12 w-12 rounded-2xl bg-brand-500 text-white flex items-center justify-center shrink-0 animate-bounce">
                <BellRing className="h-6 w-6" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black uppercase text-brand-700 bg-brand-100 px-2 py-0.5 rounded-full">
                    {t("New Lead (Expires in 2:45)", "नया काम (2:45 मिनट शेष)")}
                  </span>
                  <span className="text-xs font-bold text-slate-600">2.1 km away</span>
                </div>
                <h3 className="text-base font-bold text-navy-950 mt-0.5">
                  Tap Repair & Flush Tank Leakage
                </h3>
                <p className="text-xs text-slate-500">
                  Andheri West, Mumbai • Customer: Pooja D.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 w-full sm:w-auto">
              <div className="text-right hidden sm:block">
                <span className="text-xs text-slate-400 block font-medium">Estimated Pay</span>
                <span className="text-lg font-black text-emerald-600">₹450</span>
              </div>
              <Link href="/provider/jobs/requests" className="w-full sm:w-auto">
                <Button variant="secondary" size="md" className="w-full font-bold rounded-xl gap-1">
                  <span>{t("View & Accept Lead", "देखें व स्वीकार करें")}</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </div>
          </div>
        )}

        {/* Earnings Stats Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card">
            <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
              <span>{t("Today's Earnings", "आज की कमाई")}</span>
              <CoinsIcon />
            </div>
            <div className="text-xl font-black text-navy-950">₹1,450</div>
            <span className="text-[10px] text-emerald-600 font-bold">2 jobs finished</span>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card">
            <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
              <span>{t("Wallet Balance", "वॉलेट बैलेंस")}</span>
              <Wallet className="h-4 w-4 text-brand-600" />
            </div>
            <div className="text-xl font-black text-navy-950">₹4,200</div>
            <Link href="/provider/earnings" className="text-[10px] text-brand-600 font-bold hover:underline">
              Withdraw to UPI →
            </Link>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card">
            <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
              <span>{t("Performance Rating", "रेटिंग स्कोर")}</span>
              <Star className="h-4 w-4 text-amber-500 fill-amber-500" />
            </div>
            <div className="text-xl font-black text-navy-950">4.92 ★</div>
            <span className="text-[10px] text-slate-500">340+ verified ratings</span>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-card">
            <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
              <span>{t("Acceptance Rate", "स्वीकृति दर")}</span>
              <TrendingUp className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="text-xl font-black text-navy-950">96%</div>
            <span className="text-[10px] text-emerald-600 font-bold">Top Partner Tier</span>
          </div>
        </div>

        {/* Current Active Job in Progress Card */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500 animate-ping" />
              <h3 className="text-sm font-bold text-navy-950">
                {t("Currently Active Job in Progress", "चालू कार्य (कार्य प्रगति पर)")}
              </h3>
            </div>
            <Badge variant="warning">Order #KC-89214</Badge>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            <div className="md:col-span-8 space-y-1.5 text-xs">
              <h4 className="text-base font-bold text-navy-950">
                Tap Repair & Leakage Fixing
              </h4>
              <p className="text-slate-600">
                Flat 402, Royal Palms Residency, Andheri West, Mumbai
              </p>
              <div className="flex items-center gap-3 pt-1 text-slate-500">
                <span>Customer: Pooja Deshmukh</span>
                <span>•</span>
                <span className="text-emerald-700 font-bold">Pay: ₹228</span>
              </div>
            </div>

            <div className="md:col-span-4 flex sm:justify-end gap-2">
              <Link href="/provider/jobs/active">
                <Button variant="default" size="sm" className="font-bold rounded-xl gap-1">
                  <span>{t("Open Job & Enter OTP", "OTP दर्ज करें")}</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function CoinsIcon() {
  return (
    <svg className="h-4 w-4 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}
