"use client";

import React, { useState } from "react";
import {
  Users,
  Search,
  Filter,
  ShieldAlert,
  CheckCircle2,
  Phone,
  MapPin,
  Ban,
  RotateCcw,
} from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";

export default function AdminCustomersPage() {
  const [searchTerm, setSearchTerm] = useState("");

  const [customers, setCustomers] = useState([
    {
      id: "cust-1",
      name: "Pooja Deshmukh",
      phone: "+91 98111 22334",
      city: "Mumbai",
      area: "Andheri West",
      totalBookings: 8,
      lifetimeSpend: 4850,
      status: "ACTIVE",
      joinedDate: "12 Aug 2026",
    },
    {
      id: "cust-2",
      name: "Vikram Singhania",
      phone: "+91 98222 33445",
      city: "Delhi NCR",
      area: "Gurugram Sec 49",
      totalBookings: 14,
      lifetimeSpend: 16200,
      status: "ACTIVE",
      joinedDate: "05 Jul 2026",
    },
    {
      id: "cust-3",
      name: "Ananya Iyer",
      phone: "+91 98333 44556",
      city: "Bengaluru",
      area: "Indiranagar",
      totalBookings: 5,
      lifetimeSpend: 2900,
      status: "ACTIVE",
      joinedDate: "18 Sep 2026",
    },
    {
      id: "cust-4",
      name: "Manoj Chawla",
      phone: "+91 98444 55667",
      city: "Delhi NCR",
      area: "Dwarka Sector 12",
      totalBookings: 1,
      lifetimeSpend: 199,
      status: "SUSPENDED",
      joinedDate: "01 Nov 2026",
    },
  ]);

  const toggleStatus = (id: string) => {
    setCustomers(
      customers.map((c) =>
        c.id === id
          ? { ...c, status: c.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" }
          : c
      )
    );
  };

  const filtered = customers.filter(
    (c) =>
      c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      c.phone.includes(searchTerm) ||
      c.city.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Customer Accounts Directory</h1>
          <p className="text-xs text-slate-500">
            Monitor registered customers, booking history, lifetime value, and enforce account suspensions.
          </p>
        </div>
        <span className="text-xs font-bold text-navy-900 bg-slate-200/80 px-3 py-1.5 rounded-full self-start">
          Total Customers: {customers.length}
        </span>
      </div>

      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search customer by name, phone (+91), or city..."
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 pl-10 pr-4 py-2.5 text-xs text-navy-950 focus:outline-none focus:ring-2 focus:ring-primary focus:bg-white"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400 font-semibold uppercase tracking-wider">
                <th className="pb-3">Customer</th>
                <th className="pb-3">Contact</th>
                <th className="pb-3">City / Hub</th>
                <th className="pb-3">Bookings</th>
                <th className="pb-3">Lifetime GMV</th>
                <th className="pb-3">Status</th>
                <th className="pb-3 text-right">Moderation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50 transition">
                  <td className="py-3.5">
                    <span className="font-bold text-navy-950 block">{c.name}</span>
                    <span className="text-[10px] text-slate-400">Joined: {c.joinedDate}</span>
                  </td>
                  <td className="py-3.5 font-mono text-slate-600">{c.phone}</td>
                  <td className="py-3.5 text-slate-600">
                    <span>{c.city}</span>
                    <span className="text-[10px] text-slate-400 block">{c.area}</span>
                  </td>
                  <td className="py-3.5 font-bold text-navy-950">{c.totalBookings} orders</td>
                  <td className="py-3.5 font-black text-emerald-600">
                    {formatCurrency(c.lifetimeSpend)}
                  </td>
                  <td className="py-3.5">
                    <Badge variant={c.status === "ACTIVE" ? "success" : "danger"} size="sm">
                      {c.status}
                    </Badge>
                  </td>
                  <td className="py-3.5 text-right">
                    <button
                      onClick={() => toggleStatus(c.id)}
                      className={`text-xs font-bold px-3 py-1 rounded-xl transition ${
                        c.status === "ACTIVE"
                          ? "text-red-600 hover:bg-red-50"
                          : "text-emerald-600 hover:bg-emerald-50"
                      }`}
                    >
                      {c.status === "ACTIVE" ? "Suspend Account" : "Unsuspend"}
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
