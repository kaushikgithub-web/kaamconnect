"use client";

import React from "react";
import Link from "next/link";
import {
  TrendingUp,
  Users,
  Briefcase,
  CalendarCheck2,
  AlertTriangle,
  ShieldCheck,
  Percent,
  CheckCircle2,
  Clock,
  ArrowRight,
  ExternalLink,
} from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

export default function AdminOverviewPage() {
  const kpis = [
    { title: "Gross Marketplace Volume (GMV)", value: "₹14,82,500", change: "+18.4% this month", isPositive: true, icon: TrendingUp },
    { title: "Platform Net Revenue (Take Rate 10%)", value: "₹1,48,250", change: "Commission earned", isPositive: true, icon: Percent },
    { title: "Verified Active Service Pros", value: "1,248", change: "Across 8 city hubs", isPositive: true, icon: Briefcase },
    { title: "Fulfilled Bookings", value: "4,892", change: "98.2% completion rate", isPositive: true, icon: CalendarCheck2 },
  ];

  const recentBookings = [
    { id: "KC-89214", customer: "Pooja Deshmukh", pro: "Ramesh Sharma (Plumber)", city: "Mumbai", amount: 228, status: "IN_PROGRESS", time: "18m ago" },
    { id: "KC-89213", customer: "Vikram Singhania", pro: "Mohammed Ansari (Mistri)", city: "Delhi NCR", amount: 899, status: "COMPLETED", time: "45m ago" },
    { id: "KC-89212", customer: "Ananya Iyer", pro: "Sunil Verma (Electrician)", city: "Bengaluru", amount: 349, status: "ASSIGNED", time: "1h ago" },
    { id: "KC-89211", customer: "Rajesh Bakshi", pro: "Pending Dispatch", city: "Lucknow", amount: 299, status: "REQUESTED", time: "2h ago" },
  ];

  return (
    <div className="space-y-6">
      {/* Page Title & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Executive Operations Dashboard</h1>
          <p className="text-xs text-slate-500">
            Real-time platform telemetry across customer demand, worker supply, and commission revenue.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/admin/verification">
            <Button variant="default" size="sm" className="font-bold rounded-xl gap-1.5">
              <ShieldCheck className="h-4 w-4" />
              <span>Verify Providers (2)</span>
            </Button>
          </Link>
          <Link href="/admin/commission">
            <Button variant="outline" size="sm" className="font-bold rounded-xl gap-1.5">
              <Percent className="h-4 w-4" />
              <span>Commission Rules</span>
            </Button>
          </Link>
        </div>
      </div>

      {/* Critical Alert Banner */}
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5 text-amber-900 font-semibold">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
          <span>
            Operations Alert: <strong>2 Partner KYC submissions</strong> require document approval. <strong>1 Customer dispute</strong> pending resolution.
          </span>
        </div>
        <div className="flex gap-2">
          <Link href="/admin/verification" className="font-bold text-brand-700 underline shrink-0">
            Review KYC →
          </Link>
          <Link href="/admin/complaints" className="font-bold text-red-600 underline shrink-0">
            View Dispute →
          </Link>
        </div>
      </div>

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((kpi, idx) => {
          const Icon = kpi.icon;
          return (
            <div key={idx} className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card space-y-3">
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span className="font-medium line-clamp-1">{kpi.title}</span>
                <div className="h-8 w-8 rounded-xl bg-slate-50 text-navy-900 flex items-center justify-center border border-slate-100">
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <div className="text-2xl font-black text-navy-950">{kpi.value}</div>
              <div className="text-[11px] text-emerald-600 font-semibold flex items-center gap-1">
                <span>{kpi.change}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Recent Bookings Live Dispatch Table */}
      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="space-y-0.5">
            <h2 className="text-base font-bold text-navy-950">Live Booking Dispatch Activity</h2>
            <p className="text-xs text-slate-500">Real-time status transitions and assigned service workers</p>
          </div>
          <Link href="/admin/bookings" className="text-xs font-bold text-brand-600 hover:underline">
            View All Bookings →
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400 font-semibold uppercase tracking-wider">
                <th className="pb-3">Order ID</th>
                <th className="pb-3">Customer</th>
                <th className="pb-3">Assigned Pro</th>
                <th className="pb-3">Hub</th>
                <th className="pb-3">Fare</th>
                <th className="pb-3">Status</th>
                <th className="pb-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentBookings.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50 transition">
                  <td className="py-3 font-mono font-bold text-navy-950">{b.id}</td>
                  <td className="py-3 font-semibold text-slate-800">{b.customer}</td>
                  <td className="py-3 text-slate-600">{b.pro}</td>
                  <td className="py-3 text-slate-500">{b.city}</td>
                  <td className="py-3 font-bold text-navy-950">{formatCurrency(b.amount)}</td>
                  <td className="py-3">
                    <Badge
                      variant={
                        b.status === "COMPLETED"
                          ? "success"
                          : b.status === "IN_PROGRESS"
                          ? "secondary"
                          : b.status === "ASSIGNED"
                          ? "primary"
                          : "warning"
                      }
                      size="sm"
                    >
                      {b.status}
                    </Badge>
                  </td>
                  <td className="py-3 text-right">
                    <Link href={`/admin/assignments`}>
                      <span className="font-bold text-brand-600 hover:underline cursor-pointer">
                        Manage
                      </span>
                    </Link>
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
