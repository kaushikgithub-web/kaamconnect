"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  CalendarCheck2,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  MapPin,
  ArrowRight,
  ShieldCheck,
} from "lucide-react";
import { SAMPLE_BOOKINGS } from "@/lib/constants";
import { formatCurrency } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

export default function AdminAllBookingsPage() {
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  const extendedBookings = [
    ...SAMPLE_BOOKINGS,
    {
      id: "bkg-103",
      bookingCode: "KC-89218",
      customerId: "cust-2",
      customerName: "Vikram Singhania",
      customerPhone: "+91 98222 33445",
      serviceId: "srv-fan-install",
      serviceName: "Ceiling Fan Installation & Repair",
      serviceNameHi: "सीलिंग फैन फिटिंग व रिपेयर",
      categorySlug: "electrician",
      status: "ASSIGNED" as any,
      paymentStatus: "PENDING" as any,
      pricingType: "FIXED" as any,
      baseAmount: 149,
      platformFee: 29,
      totalAmount: 178,
      scheduledDate: "17 Nov 2026",
      scheduledTimeSlot: "11:00 AM - 01:00 PM",
      address: {
        line1: "Villa 14, Nirvana Country",
        area: "Gurugram Sec 49",
        city: "Delhi NCR",
        pincode: "122018",
      },
      providerId: "prov-3",
      providerName: "Sunil Kumar Verma",
      providerPhone: "+91 99112 34567",
      providerRating: 4.92,
      createdAt: "2026-11-16T11:00:00Z",
    },
  ];

  const filtered = extendedBookings.filter((b) => {
    const matchesSearch =
      b.bookingCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
      b.customerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (b.providerName && b.providerName.toLowerCase().includes(searchTerm.toLowerCase()));
    const matchesStatus = statusFilter === "ALL" || b.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Master Bookings Ledger</h1>
          <p className="text-xs text-slate-500">
            Monitor all customer requests, scheduled slots, active technicians, and payment statuses.
          </p>
        </div>

        <Link href="/admin/assignments">
          <Button variant="default" size="sm" className="font-bold rounded-xl gap-1.5">
            <span>Manual Dispatch Console</span>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </div>

      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by Booking ID (KC-...), customer, or worker name..."
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 pl-10 pr-4 py-2.5 text-xs text-navy-950 focus:outline-none focus:ring-2 focus:ring-primary focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto">
            {["ALL", "REQUESTED", "ASSIGNED", "IN_PROGRESS", "COMPLETED"].map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`rounded-xl px-3 py-2 text-xs font-bold transition shrink-0 ${
                  statusFilter === st
                    ? "bg-navy-900 text-white shadow-sm"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400 font-semibold uppercase tracking-wider">
                <th className="pb-3">Order ID</th>
                <th className="pb-3">Customer & Location</th>
                <th className="pb-3">Service</th>
                <th className="pb-3">Assigned Pro</th>
                <th className="pb-3">Slot</th>
                <th className="pb-3">Amount</th>
                <th className="pb-3">Status</th>
                <th className="pb-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50 transition">
                  <td className="py-3.5 font-mono font-bold text-navy-950">{b.bookingCode}</td>
                  <td className="py-3.5">
                    <span className="font-bold text-navy-950 block">{b.customerName}</span>
                    <span className="text-[10px] text-slate-500">{b.address.area}, {b.address.city}</span>
                  </td>
                  <td className="py-3.5 text-slate-800 font-medium">{b.serviceName}</td>
                  <td className="py-3.5">
                    {b.providerName ? (
                      <span className="font-bold text-brand-700">{b.providerName}</span>
                    ) : (
                      <span className="text-amber-600 font-bold">Unassigned</span>
                    )}
                  </td>
                  <td className="py-3.5 text-slate-600">
                    <span>{b.scheduledDate}</span>
                    <span className="text-[10px] text-slate-400 block">{b.scheduledTimeSlot}</span>
                  </td>
                  <td className="py-3.5 font-black text-navy-950">{formatCurrency(b.totalAmount)}</td>
                  <td className="py-3.5">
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
                  <td className="py-3.5 text-right">
                    <Link href={`/admin/assignments`}>
                      <span className="text-xs font-bold text-brand-600 hover:underline cursor-pointer">
                        Dispatch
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
