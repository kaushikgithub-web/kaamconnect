"use client";

import React from "react";
import { Star, ShieldCheck, Award, ThumbsUp, CheckCircle } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { ProviderNav } from "@/components/provider/ProviderNav";
import { RatingStars } from "@/components/ui/RatingStars";

export default function ProviderReviewsPage() {
  const { t } = useLanguage();

  const reviews = [
    {
      id: "r-1",
      customerName: "Pooja Deshmukh",
      service: "Tap Repair & Leakage Fixing",
      rating: 5,
      date: "16 Nov 2026",
      comment: "Ramesh ji arrived right on time and fixed the dripping tap cleanly. Polite, professional, and wore his KaamConnect ID.",
      tags: ["On Time", "Clean Work", "Polite"],
    },
    {
      id: "r-2",
      customerName: "Anil Kapoor",
      service: "Water Motor Pipeline Bypass",
      rating: 5,
      date: "15 Nov 2026",
      comment: "Excellent pipe fitting skills. Solved our motor vibration problem that two previous plumbers couldn't fix.",
      tags: ["Master Craft", "Expert"],
    },
    {
      id: "r-3",
      customerName: "Vikram Mehta",
      service: "Concealed Flush Valve Repair",
      rating: 4.8,
      date: "11 Nov 2026",
      comment: "Great experience. Honest pricing as per the app without asking for extra charges.",
      tags: ["Fair Pricing"],
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50">
      <ProviderNav />

      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-black text-navy-950">
            {t("Customer Reviews & Ratings", "ग्राहकों की समीक्षाएं व रेटिंग")}
          </h1>
          <p className="text-xs text-slate-500">
            {t(
              "Maintain a rating above 4.5 to get priority lead matching and zero platform penalties.",
              "प्राथमिकता से काम पाने हेतु 4.5 से ऊपर रेटिंग बनाए रखें।"
            )}
          </p>
        </div>

        {/* Rating Hero Card */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card grid grid-cols-1 sm:grid-cols-12 gap-6 items-center">
          <div className="sm:col-span-5 text-center sm:text-left sm:border-r border-slate-100 sm:pr-6 space-y-1">
            <div className="text-4xl font-black text-navy-950">4.92 ★</div>
            <RatingStars rating={4.92} size="lg" showNumber={false} />
            <p className="text-xs text-slate-500 pt-1">
              {t("Based on 342 verified customer jobs", "342 सत्यापित कार्यों के आधार पर")}
            </p>
          </div>

          <div className="sm:col-span-7 space-y-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="w-12 text-slate-500 font-bold">5 Star</span>
              <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full bg-amber-400 w-[92%]" />
              </div>
              <span className="w-8 text-right font-bold text-slate-700">92%</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-12 text-slate-500 font-bold">4 Star</span>
              <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full bg-amber-400 w-[6%]" />
              </div>
              <span className="w-8 text-right font-bold text-slate-700">6%</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-12 text-slate-500 font-bold">3 Star</span>
              <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                <div className="h-full bg-amber-400 w-[2%]" />
              </div>
              <span className="w-8 text-right font-bold text-slate-700">2%</span>
            </div>
          </div>
        </div>

        {/* Reviews List */}
        <div className="space-y-4">
          {reviews.map((rev) => (
            <div
              key={rev.id}
              className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-3"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-navy-950">{rev.customerName}</h4>
                  <span className="text-[11px] text-brand-600 font-semibold">{rev.service}</span>
                </div>
                <div className="text-right">
                  <RatingStars rating={rev.rating} size="sm" />
                  <span className="text-[10px] text-slate-400 block mt-0.5">{rev.date}</span>
                </div>
              </div>

              <p className="text-xs text-slate-700 leading-relaxed italic bg-slate-50 p-3 rounded-2xl border border-slate-100">
                &ldquo;{rev.comment}&rdquo;
              </p>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {rev.tags.map((tag, i) => (
                  <span
                    key={i}
                    className="rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold"
                  >
                    ✓ {tag}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
