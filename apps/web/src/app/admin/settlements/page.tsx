"use client";

import React, { useState } from "react";
import {
  Wallet,
  CheckCircle2,
  Clock,
  ArrowUpRight,
  ShieldCheck,
  Send,
} from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

export default function AdminSettlementsPage() {
  const [batches, setBatches] = useState([
    {
      id: "set-101",
      providerName: "Ramesh Sharma",
      trade: "Plumber",
      upiId: "ramesh.sharma@okhdfcbank",
      jobsCount: 6,
      netPayable: 1450,
      status: "PENDING_DISBURSEMENT",
    },
    {
      id: "set-102",
      providerName: "Mohammed Ansari",
      trade: "Master Mason",
      upiId: "mohd.ansari@paytm",
      jobsCount: 3,
      netPayable: 2550,
      status: "PENDING_DISBURSEMENT",
    },
    {
      id: "set-103",
      providerName: "Sunil Verma",
      trade: "Electrician",
      upiId: "sunil.verma@icici",
      jobsCount: 8,
      netPayable: 2890,
      status: "SETTLED_SUCCESS",
    },
  ]);

  const [settledNotice, setSettledNotice] = useState<string | null>(null);

  const handleDisburse = (id: string, name: string) => {
    setBatches(
      batches.map((b) =>
        b.id === id ? { ...b, status: "SETTLED_SUCCESS" } : b
      )
    );
    setSettledNotice(`Payout dispatched to ${name} via Razorpay Payouts API.`);
    setTimeout(() => setSettledNotice(null), 4000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Partner Settlements & Bank Disbursements</h1>
          <p className="text-xs text-slate-500">
            Automated T+1 provider payout queues, UPI disbursement logs, and platform liquidity management.
          </p>
        </div>
      </div>

      {settledNotice && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 className="h-4 w-4" />
          <span>{settledNotice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-card">
          <span className="text-xs text-slate-500 block mb-1">Total Payouts Disbursed</span>
          <div className="text-2xl font-black text-navy-950">₹12,48,500</div>
          <span className="text-[10px] text-emerald-600 font-bold">100% successful UPI transfers</span>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-card">
          <span className="text-xs text-slate-500 block mb-1">Pending in Settlement Queue</span>
          <div className="text-2xl font-black text-amber-600">₹4,000</div>
          <span className="text-[10px] text-slate-400">2 pending partner transfers</span>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-card">
          <span className="text-xs text-slate-500 block mb-1">Razorpay Payouts Gateway</span>
          <div className="text-2xl font-black text-emerald-600">Operational</div>
          <span className="text-[10px] text-slate-500">Instant IMPS/UPI Enabled</span>
        </div>
      </div>

      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
        <h3 className="text-sm font-bold text-navy-950">Pending Partner Payout Batch</h3>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400 font-semibold uppercase tracking-wider">
                <th className="pb-3">Partner Name</th>
                <th className="pb-3">Trade</th>
                <th className="pb-3">UPI ID</th>
                <th className="pb-3">Completed Jobs</th>
                <th className="pb-3">Net Payable</th>
                <th className="pb-3">Status</th>
                <th className="pb-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50 transition">
                  <td className="py-3.5 font-bold text-navy-950">{b.providerName}</td>
                  <td className="py-3.5 text-slate-600">{b.trade}</td>
                  <td className="py-3.5 font-mono text-slate-600">{b.upiId}</td>
                  <td className="py-3.5 font-semibold text-slate-800">{b.jobsCount} jobs</td>
                  <td className="py-3.5 font-black text-emerald-600 text-sm">
                    {formatCurrency(b.netPayable)}
                  </td>
                  <td className="py-3.5">
                    <Badge
                      variant={b.status === "SETTLED_SUCCESS" ? "success" : "warning"}
                      size="sm"
                    >
                      {b.status}
                    </Badge>
                  </td>
                  <td className="py-3.5 text-right">
                    {b.status === "PENDING_DISBURSEMENT" ? (
                      <Button
                        onClick={() => handleDisburse(b.id, b.providerName)}
                        variant="default"
                        size="sm"
                        className="font-bold rounded-xl"
                      >
                        Release Payout
                      </Button>
                    ) : (
                      <span className="text-emerald-600 font-bold">Disbursed ✓</span>
                    )}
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
