"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Briefcase,
  Search,
  ShieldCheck,
  Star,
  Power,
  Ban,
  Filter,
  ArrowRight,
} from "lucide-react";
import { VERIFIED_PROVIDERS } from "@/lib/constants";
import { formatCurrency } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

export default function AdminProvidersPage() {
  const [searchTerm, setSearchTerm] = useState("");
  const [providers, setProviders] = useState(VERIFIED_PROVIDERS);

  const toggleAvailability = (id: string) => {
    setProviders(
      providers.map((p) =>
        p.id === id
          ? { ...p, availability: p.availability === "ONLINE" ? "OFFLINE" : "ONLINE" }
          : p
      )
    );
  };

  const filtered = providers.filter(
    (p) =>
      p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.trade.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.city.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Service Professionals Fleet</h1>
          <p className="text-xs text-slate-500">
            Monitor active work supply, ratings, daily rates, and KYC verification statuses across trades.
          </p>
        </div>
        <Link href="/admin/verification">
          <Button variant="default" size="sm" className="font-bold rounded-xl gap-1.5">
            <ShieldCheck className="h-4 w-4" />
            <span>KYC Verification Queue</span>
          </Button>
        </Link>
      </div>

      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
        <div className="relative">
          <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search provider by name, trade (Plumber, Mistri), or city..."
            className="w-full rounded-2xl border border-slate-200 bg-slate-50 pl-10 pr-4 py-2.5 text-xs text-navy-950 focus:outline-none focus:ring-2 focus:ring-primary focus:bg-white"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400 font-semibold uppercase tracking-wider">
                <th className="pb-3">Provider</th>
                <th className="pb-3">Trade & Skills</th>
                <th className="pb-3">City Hub</th>
                <th className="pb-3">Rating</th>
                <th className="pb-3">Jobs Completed</th>
                <th className="pb-3">Daily Rate</th>
                <th className="pb-3">Status</th>
                <th className="pb-3 text-right">Duty Override</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50 transition">
                  <td className="py-3.5">
                    <div className="flex items-center gap-2.5">
                      <div className="h-9 w-9 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                        <img src={p.avatar} alt={p.name} className="h-full w-full object-cover" />
                      </div>
                      <div>
                        <div className="flex items-center gap-1">
                          <span className="font-bold text-navy-950">{p.name}</span>
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                        </div>
                        <span className="text-[10px] text-slate-400 font-mono">{p.phone}</span>
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5">
                    <span className="font-semibold text-brand-700 block">{p.trade}</span>
                    <span className="text-[10px] text-slate-500">{p.experienceYears} Yrs Experience</span>
                  </td>
                  <td className="py-3.5 text-slate-600 font-medium">{p.city}</td>
                  <td className="py-3.5">
                    <span className="font-black text-navy-950">★ {p.rating}</span>
                    <span className="text-[10px] text-slate-400 block">({p.reviewsCount} reviews)</span>
                  </td>
                  <td className="py-3.5 font-bold text-slate-800">{p.completedJobs} orders</td>
                  <td className="py-3.5 font-black text-navy-950">₹{p.dailyRate} / day</td>
                  <td className="py-3.5">
                    <Badge variant={p.availability === "ONLINE" ? "success" : "default"} size="sm">
                      {p.availability}
                    </Badge>
                  </td>
                  <td className="py-3.5 text-right">
                    <button
                      onClick={() => toggleAvailability(p.id)}
                      className={`text-[11px] font-bold px-2.5 py-1 rounded-xl transition ${
                        p.availability === "ONLINE"
                          ? "bg-slate-100 text-slate-700 hover:bg-slate-200"
                          : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                      }`}
                    >
                      {p.availability === "ONLINE" ? "Set Offline" : "Set Online"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
