"use client";

import React from "react";
import {
  TrendingUp,
  Percent,
  CalendarCheck2,
  Users,
  Briefcase,
  Award,
} from "lucide-react";
import { formatCurrency } from "@/lib/utils";

export default function AdminAnalyticsPage() {
  const cityShares = [
    { city: "Delhi NCR", gmv: 563350, share: 38 },
    { city: "Mumbai", gmv: 415100, share: 28 },
    { city: "Bengaluru", gmv: 296500, share: 20 },
    { city: "Lucknow & Jaipur", gmv: 207550, share: 14 },
  ];

  const categoryVolumes = [
    { name: "Plumbing Services", bookings: 1640, rev: 49200 },
    { name: "Mistri & Construction Labor", bookings: 1210, rev: 54450 },
    { name: "Electrician Services", bookings: 1140, rev: 31920 },
    { name: "AC & Appliance Repair", bookings: 902, rev: 12680 },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-black text-navy-950">Marketplace Business Analytics</h1>
        <p className="text-xs text-slate-500">
          Financial growth trajectory, category-wise revenue distribution, and unit economics.
        </p>
      </div>

      {/* Top 4 KPI Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-card">
          <span className="text-xs text-slate-500 block mb-1">Annualized Run-Rate (ARR)</span>
          <div className="text-2xl font-black text-navy-950">₹1.78 Cr</div>
          <span className="text-[10px] text-emerald-600 font-bold">+24% month-over-month</span>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-card">
          <span className="text-xs text-slate-500 block mb-1">Average Order Value (AOV)</span>
          <div className="text-2xl font-black text-navy-950">₹685</div>
          <span className="text-[10px] text-slate-400">Blended across trades</span>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-card">
          <span className="text-xs text-slate-500 block mb-1">Fulfillment Success Rate</span>
          <div className="text-2xl font-black text-emerald-600">98.4%</div>
          <span className="text-[10px] text-slate-400">Under 45-min arrival</span>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-card">
          <span className="text-xs text-slate-500 block mb-1">Partner Monthly Retention</span>
          <div className="text-2xl font-black text-navy-950">94.2%</div>
          <span className="text-[10px] text-emerald-600 font-bold">Low worker churn</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* City GMV Distribution */}
        <div className="lg:col-span-6 rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <h3 className="text-sm font-bold text-navy-950">City Hub GMV Contribution</h3>

          <div className="space-y-4 text-xs">
            {cityShares.map((c) => (
              <div key={c.city} className="space-y-1.5">
                <div className="flex justify-between font-semibold">
                  <span className="text-navy-950">{c.city}</span>
                  <span className="text-emerald-700 font-bold">{formatCurrency(c.gmv)} ({c.share}%)</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-brand-500 rounded-full"
                    style={{ width: `${c.share}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Category Contribution */}
        <div className="lg:col-span-6 rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <h3 className="text-sm font-bold text-navy-950">Top Revenue Producing Trades</h3>

          <div className="space-y-3 text-xs">
            {categoryVolumes.map((cat) => (
              <div
                key={cat.name}
                className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-100"
              >
                <div>
                  <span className="font-bold text-navy-950 block">{cat.name}</span>
                  <span className="text-slate-400 text-[10px]">{cat.bookings} fulfilled bookings</span>
                </div>
                <div className="text-right">
                  <span className="font-black text-emerald-600 text-sm">
                    {formatCurrency(cat.rev)}
                  </span>
                  <span className="text-[10px] text-slate-400 block">Commission earned</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
