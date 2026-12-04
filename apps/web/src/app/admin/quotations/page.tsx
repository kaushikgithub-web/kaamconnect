"use client";

import React, { useState } from "react";
import {
  FileSpreadsheet,
  CheckCircle2,
  Clock,
  MapPin,
  Send,
  Eye,
} from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

export default function AdminQuotationsPage() {
  const [quotes, setQuotes] = useState([
    {
      id: "q-1",
      customerName: "Rohan Kapoor",
      phone: "+91 98111 88776",
      service: "Full 3BHK Wall Putty & Texture Painting",
      city: "Delhi NCR (Gurugram)",
      estimatedArea: "1,850 sq. ft.",
      proQuote: 24500,
      inspectionDate: "15 Nov 2026",
      status: "AWAITING_APPROVAL",
    },
    {
      id: "q-2",
      customerName: "Meenakshi Sundaram",
      phone: "+91 98222 99887",
      service: "Kitchen Backsplash & Floor Marble Polish",
      city: "Bengaluru (Koramangala)",
      estimatedArea: "320 sq. ft.",
      proQuote: 8200,
      inspectionDate: "14 Nov 2026",
      status: "APPROVED_TO_CUSTOMER",
    },
  ]);

  const approveQuote = (id: string) => {
    setQuotes(
      quotes.map((q) =>
        q.id === id ? { ...q, status: "APPROVED_TO_CUSTOMER" } : q
      )
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Site Inspection Quotations</h1>
          <p className="text-xs text-slate-500">
            Review and approve custom contractor estimates submitted after on-site inspection for painting and renovation.
          </p>
        </div>
      </div>

      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400 font-semibold uppercase tracking-wider">
                <th className="pb-3">Customer</th>
                <th className="pb-3">Project / Service</th>
                <th className="pb-3">Area / Scope</th>
                <th className="pb-3">Quoted Amount</th>
                <th className="pb-3">Inspection Date</th>
                <th className="pb-3">Status</th>
                <th className="pb-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {quotes.map((q) => (
                <tr key={q.id} className="hover:bg-slate-50 transition">
                  <td className="py-3.5">
                    <span className="font-bold text-navy-950 block">{q.customerName}</span>
                    <span className="text-[10px] text-slate-400 font-mono">{q.phone}</span>
                  </td>
                  <td className="py-3.5 font-medium text-slate-800">{q.service}</td>
                  <td className="py-3.5 text-slate-600">{q.estimatedArea}</td>
                  <td className="py-3.5 font-black text-navy-950 text-sm">
                    {formatCurrency(q.proQuote)}
                  </td>
                  <td className="py-3.5 text-slate-500">{q.inspectionDate}</td>
                  <td className="py-3.5">
                    <Badge
                      variant={q.status === "AWAITING_APPROVAL" ? "warning" : "success"}
                      size="sm"
                    >
                      {q.status}
                    </Badge>
                  </td>
                  <td className="py-3.5 text-right">
                    {q.status === "AWAITING_APPROVAL" ? (
                      <Button
                        onClick={() => approveQuote(q.id)}
                        variant="default"
                        size="sm"
                        className="font-bold rounded-xl"
                      >
                        Approve & Send
                      </Button>
                    ) : (
                      <span className="text-emerald-600 font-bold">Sent to Customer ✓</span>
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
