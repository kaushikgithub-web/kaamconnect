"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  User,
  ShieldCheck,
  Phone,
  MapPin,
  Award,
  Wallet,
  Globe,
  LogOut,
  QrCode,
  Edit2,
  Check,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { ProviderNav } from "@/components/provider/ProviderNav";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Logo } from "@/components/common/Logo";

export default function ProviderProfilePage() {
  const { t, language, toggleLanguage } = useLanguage();

  const [name, setName] = useState("Ramesh Sharma");
  const [phone, setPhone] = useState("+91 98765 43210");
  const [trade, setTrade] = useState("Senior Plumber");
  const [dailyRate, setDailyRate] = useState("900");
  const [isSaved, setIsSaved] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2000);
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <ProviderNav />

      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-black text-navy-950">
            {t("Partner Digital ID & Profile", "कारीगर डिजिटल पहचान पत्र व प्रोफाइल")}
          </h1>
          <p className="text-xs text-slate-500">
            {t(
              "Your official verified badge, skills list, and payout bank information.",
              "आपका आधिकारिक सत्यापन बैज, हुनर सूची एवं बैंक विवरण।"
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Digital ID Badge Card */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-3xl border border-brand-300 bg-gradient-to-b from-navy-900 via-navy-950 to-navy-900 text-white p-6 shadow-floating space-y-5 relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-brand-500/20 rounded-full blur-2xl" />

              <div className="flex items-center justify-between border-b border-navy-800 pb-3">
                <div className="flex items-center gap-2">
                  <Logo variant="mark" size="sm" href="" />
                  <span className="text-sm font-black tracking-tight">KaamConnection Partner</span>
                </div>
                <span className="text-[10px] font-mono text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-800">
                  ID: KP-78210
                </span>
              </div>

              <div className="flex items-center gap-4">
                <div className="h-18 w-18 rounded-2xl overflow-hidden bg-slate-200 border-2 border-brand-400 shrink-0">
                  <img
                    src="https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=200&q=80"
                    alt="Ramesh Sharma"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-base font-bold text-white">{name}</h3>
                    <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  </div>
                  <p className="text-xs text-brand-300 font-semibold">{trade}</p>
                  <p className="text-[11px] text-slate-400">{phone}</p>
                </div>
              </div>

              <div className="pt-2 grid grid-cols-2 gap-2 text-left text-[11px]">
                <div className="rounded-xl bg-navy-800/80 p-2.5 border border-navy-700">
                  <span className="text-slate-400 block text-[10px]">Aadhaar Status</span>
                  <span className="font-bold text-emerald-400">✓ 100% Verified</span>
                </div>
                <div className="rounded-xl bg-navy-800/80 p-2.5 border border-navy-700">
                  <span className="text-slate-400 block text-[10px]">City Hub</span>
                  <span className="font-bold text-white">Mumbai (10 km)</span>
                </div>
              </div>

              <div className="pt-2 text-center text-[10px] text-slate-400 border-t border-navy-800">
                Show this digital ID card to customers at doorstep for verification.
              </div>
            </div>
          </div>

          {/* Edit Details Form */}
          <div className="lg:col-span-7 space-y-4">
            <form onSubmit={handleSave} className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
              <h3 className="text-sm font-bold text-navy-950 border-b border-slate-100 pb-3">
                {t("Manage Rates & Contacts", "दर एवं संपर्क बदलें")}
              </h3>

              <div className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    {t("Primary Trade Title", "काम का पद")}
                  </label>
                  <Input value={trade} onChange={(e) => setTrade(e.target.value)} required />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    {t("Expected Daily Rate (₹ / Day)", "अपेक्षित दैनिक दर (₹)")}
                  </label>
                  <Input
                    type="number"
                    value={dailyRate}
                    onChange={(e) => setDailyRate(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    {t("Registered Mobile (OTP Enabled)", "पंजीकृत मोबाइल नंबर")}
                  </label>
                  <Input value={phone} disabled />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between">
                <Button type="submit" variant="secondary" size="sm" className="font-bold rounded-xl shadow-glow">
                  {isSaved ? "Saved!" : t("Update Details", "अपडेट करें")}
                </Button>
                {isSaved && <span className="text-xs text-emerald-600 font-bold">✓ Profile Updated</span>}
              </div>
            </form>

            <div className="rounded-3xl border border-slate-200/80 bg-white p-4 shadow-card flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-brand-600" />
                <span className="font-semibold text-slate-800">
                  {t("Language", "भाषा")}: {language === "hi" ? "हिन्दी" : "English"}
                </span>
              </div>
              <button onClick={toggleLanguage} className="font-bold text-brand-600 underline">
                Switch
              </button>
            </div>

            <div className="pt-2">
              <Link href="/login">
                <Button variant="outline" size="sm" className="w-full text-xs text-red-600 hover:bg-red-50 border-red-200 gap-1.5">
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{t("Logout Partner Account", "पार्टनर लॉगआउट")}</span>
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
