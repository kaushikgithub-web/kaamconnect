"use client";

import React from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Calendar,
  MapPin,
  Star,
  Coins,
  ArrowRight,
  TrendingUp,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { ProviderNav } from "@/components/provider/ProviderNav";
import { formatCurrency } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { RatingStars } from "@/components/ui/RatingStars";

export default function ProviderCompletedJobsPage() {
  const { t, language } = useLanguage();

  const completedList = [
    {
      id: "cj-1",
      code: "KC-89214",
      serviceName: "Tap Repair & Leakage Fixing",
      customerName: "Pooja Deshmukh",
      area: "Andheri West, Mumbai",
      date: "16 Nov 2026, 03:45 PM",
      grossAmount: 228,
      commissionDeducted: 28,
      netPayout: 200,
      rating: 5.0,
      customerReview: "Fixed the bathroom tap very quickly, polite behavior.",
      payoutStatus: "CREDITED_WALLET",
    },
    {
      id: "cj-2",
      code: "KC-89190",
      serviceName: "Water Motor Pipeline Bypass",
      customerName: "Anil Kapoor",
      area: "Bandra West, Mumbai",
      date: "15 Nov 2026, 11:30 AM",
      grossAmount: 549,
      commissionDeducted: 55,
      netPayout: 494,
      rating: 4.8,
      customerReview: "Prompt arrival and clean workmanship.",
      payoutStatus: "PAID_TO_UPI",
    },
    {
      id: "cj-3",
      code: "KC-89110",
      serviceName: "Drain Snake Jet Unblocking",
      customerName: "Dr. Sandeep Rao",
      area: "Powai, Mumbai",
      date: "14 Nov 2026, 04:15 PM",
      grossAmount: 349,
      commissionDeducted: 35,
      netPayout: 314,
      rating: 5.0,
      customerReview: "Very professional plumber.",
      payoutStatus: "PAID_TO_UPI",
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50">
      <ProviderNav />

      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-black text-navy-950">
              {t("Completed Jobs History", "पूर्ण किए गए कार्यों का इतिहास")}
            </h1>
            <p className="text-xs text-slate-500">
              {t(
                "All verified jobs with gross amounts, platform commission deductions, and net payouts.",
                "सभी पूर्ण कार्य, कमीशन कटौती एवं शुद्ध आय का पूर्ण ब्यौरा।"
              )}
            </p>
          </div>
          <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full self-start">
            {completedList.length} {t("Jobs Fulfilled", "कार्य पूर्ण")}
          </span>
        </div>

        <div className="space-y-4">
          {completedList.map((job) => (
            <div
              key={job.id}
              className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card hover:shadow-floating transition-all space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-bold text-navy-950">{job.code}</span>
                  <Badge variant="success" size="sm">
                    {t("Payment Settled", "भुगतान प्राप्त")}
                  </Badge>
                </div>
                <span className="text-xs text-slate-400 font-medium">{job.date}</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                <div className="md:col-span-7 space-y-1.5 text-xs">
                  <h3 className="text-base font-bold text-navy-950">{job.serviceName}</h3>
                  <div className="flex items-center gap-2 text-slate-500">
                    <MapPin className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span>{job.area} ({job.customerName})</span>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <RatingStars rating={job.rating} size="sm" />
                    <span className="text-slate-600 italic">&ldquo;{job.customerReview}&rdquo;</span>
                  </div>
                </div>

                <div className="md:col-span-5 rounded-2xl bg-slate-50 p-3.5 border border-slate-200/70 text-xs space-y-1.5">
                  <div className="flex justify-between text-slate-500">
                    <span>{t("Gross Job Fare", "कुल ग्राहक बिल")}</span>
                    <span className="font-semibold text-slate-900">{formatCurrency(job.grossAmount)}</span>
                  </div>
                  <div className="flex justify-between text-red-600">
                    <span>{t("Platform Commission (10%)", "कामकनेक्ट कमीशन (10%)")}</span>
                    <span>- {formatCurrency(job.commissionDeducted)}</span>
                  </div>
                  <div className="pt-1.5 border-t border-slate-200 flex justify-between font-bold text-emerald-700 text-sm">
                    <span>{t("Net Payout Earned", "आपकी शुद्ध कमाई")}</span>
                    <span>{formatCurrency(job.netPayout)}</span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
