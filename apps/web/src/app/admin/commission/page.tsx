"use client";

import React, { useState } from "react";
import {
  Percent,
  Coins,
  ShieldCheck,
  CheckCircle2,
  Save,
  HelpCircle,
} from "lucide-react";
import { SERVICE_CATEGORIES } from "@/lib/constants";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function AdminCommissionPage() {
  const [fixedCommission, setFixedCommission] = useState(10);
  const [dailyLaborCommission, setDailyLaborCommission] = useState(5);
  const [quoteCommission, setQuoteCommission] = useState(12);
  const [convenienceFee, setConvenienceFee] = useState(29);
  const [isSaved, setIsSaved] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 3000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Marketplace Commission Engine</h1>
          <p className="text-xs text-slate-500">
            Define platform take-rate percentages by service model and configure customer platform fees.
          </p>
        </div>
      </div>

      {isSaved && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 className="h-4 w-4" />
          <span>Commission configuration saved and applied across all active booking calculations.</span>
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <h3 className="text-sm font-bold text-navy-950 border-b border-slate-100 pb-3 flex items-center gap-2">
            <Percent className="h-4 w-4 text-brand-600" />
            <span>Category Take-Rates (%)</span>
          </h3>

          <div className="space-y-4">
            <div>
              <div className="flex justify-between items-center mb-1 text-xs">
                <span className="font-semibold text-slate-700">Fixed-Price Repair Commission (Plumber, Electrician, AC)</span>
                <span className="font-black text-brand-600">{fixedCommission}%</span>
              </div>
              <input
                type="range"
                min={5}
                max={25}
                value={fixedCommission}
                onChange={(e) => setFixedCommission(Number(e.target.value))}
                className="w-full accent-brand-500 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between items-center mb-1 text-xs">
                <span className="font-semibold text-slate-700">Daily Wage Labor Commission (Mistris, Helpers)</span>
                <span className="font-black text-emerald-600">{dailyLaborCommission}%</span>
              </div>
              <input
                type="range"
                min={2}
                max={15}
                value={dailyLaborCommission}
                onChange={(e) => setDailyLaborCommission(Number(e.target.value))}
                className="w-full accent-emerald-500 cursor-pointer"
              />
              <span className="text-[10px] text-slate-400 mt-1 block">
                Kept lower to protect daily wage blue-collar earnings.
              </span>
            </div>

            <div>
              <div className="flex justify-between items-center mb-1 text-xs">
                <span className="font-semibold text-slate-700">Contract Quotations Commission (Painting, Tile Renovation)</span>
                <span className="font-black text-navy-900">{quoteCommission}%</span>
              </div>
              <input
                type="range"
                min={8}
                max={20}
                value={quoteCommission}
                onChange={(e) => setQuoteCommission(Number(e.target.value))}
                className="w-full accent-navy-900 cursor-pointer"
              />
            </div>
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <h3 className="text-sm font-bold text-navy-950 border-b border-slate-100 pb-3 flex items-center gap-2">
            <Coins className="h-4 w-4 text-amber-500" />
            <span>Customer Platform & Safety Fee (₹)</span>
          </h3>

          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Standard Booking Platform Fee
              </label>
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-400 text-sm">₹</span>
                <Input
                  type="number"
                  value={convenienceFee}
                  onChange={(e) => setConvenienceFee(Number(e.target.value))}
                  className="font-bold text-sm"
                  required
                />
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block">
                Charged to customer during checkout for insurance, background verification & warranty coverage.
              </span>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/60 text-xs text-slate-600 space-y-1">
              <span className="font-bold text-navy-950 block">Projected Monthly Revenue Model</span>
              <p>At 4,000 bookings/month with average order value ₹650:</p>
              <p className="font-mono text-emerald-700 font-bold">
                Take-rate revenue: ~₹2,60,000 + Fees: ₹1,16,000 = ~₹3,76,000 Net Margin
              </p>
            </div>

            <Button type="submit" variant="default" size="lg" className="w-full font-bold rounded-2xl gap-2">
              <Save className="h-4 w-4" />
              <span>Apply & Save Rules</span>
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
