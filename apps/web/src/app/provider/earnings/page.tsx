"use client";

import React, { useState } from "react";
import {
  Wallet,
  ArrowUpRight,
  TrendingUp,
  Coins,
  ShieldCheck,
  CheckCircle2,
  Calendar,
  Building2,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { ProviderNav } from "@/components/provider/ProviderNav";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function ProviderEarningsPage() {
  const { t } = useLanguage();

  const [upiId, setUpiId] = useState("ramesh.sharma@okhdfcbank");
  const [walletBalance, setWalletBalance] = useState(4200);
  const [withdrawSuccess, setWithdrawSuccess] = useState(false);

  const handleWithdraw = () => {
    setWithdrawSuccess(true);
    setTimeout(() => {
      setWalletBalance(0);
      setWithdrawSuccess(false);
    }, 2000);
  };

  const weeklyBreakdown = [
    { day: "Mon", date: "10 Nov", jobs: 3, gross: 1200, net: 1080 },
    { day: "Tue", date: "11 Nov", jobs: 2, gross: 900, net: 810 },
    { day: "Wed", date: "12 Nov", jobs: 4, gross: 1850, net: 1665 },
    { day: "Thu", date: "13 Nov", jobs: 1, gross: 450, net: 405 },
    { day: "Fri", date: "14 Nov", jobs: 3, gross: 1350, net: 1215 },
    { day: "Sat", date: "15 Nov", jobs: 4, gross: 2100, net: 1890 },
    { day: "Sun", date: "16 Nov", jobs: 2, gross: 850, net: 765 },
  ];

  return (
    <div className="min-h-screen bg-slate-50">
      <ProviderNav />

      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-black text-navy-950">
            {t("Earnings & Commission Ledger", "कमाई व कमीशन खाता")}
          </h1>
          <p className="text-xs text-slate-500">
            {t(
              "Transparent breakdown of your daily wages, platform commission, and instant UPI transfers.",
              "दैनिक कार्य आय, कमीशन कटौती एवं सीधे बैंक/UPI ट्रांसफर का विवरण।"
            )}
          </p>
        </div>

        {/* Big Balance & UPI Card */}
        <div className="rounded-3xl border border-brand-200 bg-gradient-to-r from-brand-600 via-brand-500 to-amber-500 text-white p-6 sm:p-8 shadow-floating">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-1">
              <span className="text-xs font-bold uppercase tracking-wider text-brand-100">
                {t("Available Wallet Balance", "उपलब्ध निकासी राशि")}
              </span>
              <div className="text-3xl sm:text-4xl font-black tracking-tight">
                {formatCurrency(walletBalance)}
              </div>
              <p className="text-xs text-brand-100">
                {t("Linked UPI:", "सम्बद्ध UPI:")} <span className="font-mono font-bold text-white">{upiId}</span>
              </p>
            </div>

            <Button
              onClick={handleWithdraw}
              disabled={walletBalance === 0 || withdrawSuccess}
              variant="default"
              size="lg"
              className="bg-navy-950 text-white hover:bg-navy-900 font-bold rounded-2xl gap-2 shadow-2xl shrink-0"
            >
              <ArrowUpRight className="h-5 w-5" />
              <span>
                {withdrawSuccess
                  ? t("Transferring to UPI...", "UPI भेजा जा रहा है...")
                  : t("Withdraw to UPI Instantly", "तुरंत UPI में निकालें")}
              </span>
            </Button>
          </div>

          {withdrawSuccess && (
            <div className="mt-4 p-3 bg-white/20 rounded-2xl text-xs font-bold text-white flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4" />
              <span>₹4,200 payout dispatched successfully to {upiId} (UTR: 6321948291)!</span>
            </div>
          )}
        </div>

        {/* High-level Metrics */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
            <span className="text-xs text-slate-500 block mb-1">
              {t("This Month's Gross Work", "इस माह का कुल कार्य")}
            </span>
            <div className="text-2xl font-black text-navy-950">₹38,400</div>
            <span className="text-[10px] text-emerald-600 font-bold">48 completed bookings</span>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
            <span className="text-xs text-slate-500 block mb-1">
              {t("Platform Commission (10%)", "कामकनेक्ट कमीशन (10%)")}
            </span>
            <div className="text-2xl font-black text-red-600">- ₹3,840</div>
            <span className="text-[10px] text-slate-400">Fixed fair platform charge</span>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
            <span className="text-xs text-slate-500 block mb-1">
              {t("Total Net In-Hand Income", "कुल शुद्ध प्राप्त आय")}
            </span>
            <div className="text-2xl font-black text-emerald-600">₹34,560</div>
            <span className="text-[10px] text-slate-500">100% disbursed to bank/UPI</span>
          </div>
        </div>

        {/* Weekly Breakdown Table */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <h3 className="text-sm font-bold text-navy-950">
            {t("Past 7 Days Daily Breakdown", "पिछले 7 दिनों का दैनिक विवरण")}
          </h3>

          <div className="divide-y divide-slate-100 text-xs">
            {weeklyBreakdown.map((row) => (
              <div key={row.date} className="py-3 flex items-center justify-between">
                <div>
                  <span className="font-bold text-navy-950">{row.day}, {row.date}</span>
                  <span className="text-slate-400 block text-[11px]">{row.jobs} jobs completed</span>
                </div>
                <div className="text-right">
                  <span className="font-black text-emerald-600 text-sm">{formatCurrency(row.net)}</span>
                  <span className="text-[10px] text-slate-400 block">Gross: {formatCurrency(row.gross)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
