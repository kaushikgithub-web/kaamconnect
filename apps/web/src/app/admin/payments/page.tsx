"use client";

import React, { useState } from "react";
import {
  CreditCard,
  Search,
  CheckCircle2,
  Clock,
  RotateCcw,
  FileText,
  Download,
} from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

export default function AdminPaymentsPage() {
  const [searchTerm, setSearchTerm] = useState("");

  const transactions = [
    {
      id: "pay_Rzp98214aB",
      bookingCode: "KC-89213",
      customer: "Vikram Singhania",
      amount: 899,
      method: "Razorpay UPI (GooglePay)",
      status: "CAPTURED",
      date: "16 Nov 2026, 12:45 PM",
    },
    {
      id: "pay_Rzp98213bC",
      bookingCode: "KC-89212",
      customer: "Ananya Iyer",
      amount: 349,
      method: "Razorpay Card (Visa)",
      status: "CAPTURED",
      date: "16 Nov 2026, 11:20 AM",
    },
    {
      id: "pay_Cash89214cD",
      bookingCode: "KC-89214",
      customer: "Pooja Deshmukh",
      amount: 228,
      method: "Cash after Service",
      status: "SETTLED_BY_PRO",
      date: "16 Nov 2026, 03:50 PM",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Payment Transactions & Invoices</h1>
          <p className="text-xs text-slate-500">
            Real-time audit log of Razorpay gateway transactions, UPI collections, and cash settlements.
          </p>
        </div>
      </div>

      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400 font-semibold uppercase tracking-wider">
                <th className="pb-3">Transaction ID</th>
                <th className="pb-3">Order Ref</th>
                <th className="pb-3">Customer</th>
                <th className="pb-3">Amount</th>
                <th className="pb-3">Method</th>
                <th className="pb-3">Status</th>
                <th className="pb-3 text-right">Invoice</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transactions.map((tx) => (
                <tr key={tx.id} className="hover:bg-slate-50 transition">
                  <td className="py-3.5 font-mono text-navy-950 font-bold">{tx.id}</td>
                  <td className="py-3.5 font-mono text-slate-600">{tx.bookingCode}</td>
                  <td className="py-3.5 font-semibold text-slate-800">{tx.customer}</td>
                  <td className="py-3.5 font-black text-navy-950 text-sm">{formatCurrency(tx.amount)}</td>
                  <td className="py-3.5 text-slate-600">{tx.method}</td>
                  <td className="py-3.5">
                    <Badge variant="success" size="sm">
                      {tx.status}
                    </Badge>
                  </td>
                  <td className="py-3.5 text-right">
                    <button className="text-brand-600 font-bold hover:underline inline-flex items-center gap-1">
                      <Download className="h-3 w-3" />
                      <span>PDF</span>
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
