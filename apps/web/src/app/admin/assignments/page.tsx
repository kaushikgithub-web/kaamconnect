"use client";

import React, { useState } from "react";
import {
  UserCheck,
  CheckCircle2,
  MapPin,
  Clock,
  Send,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import { VERIFIED_PROVIDERS } from "@/lib/constants";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

export default function AdminAssignmentsPage() {
  const [unassignedJobs, setUnassignedJobs] = useState([
    {
      id: "bkg-901",
      code: "KC-89220",
      customerName: "Dr. Arvind Saxena",
      phone: "+91 98777 66554",
      service: "Split AC Jet Foam Service",
      city: "Delhi NCR",
      area: "Vasant Kunj, South Delhi",
      scheduledDate: "Today • 04:00 PM - 06:00 PM",
      amount: 499,
      assignedProId: "",
    },
    {
      id: "bkg-902",
      code: "KC-89221",
      customerName: "Sunita Roy",
      phone: "+91 98888 77665",
      service: "Master Mistri (8-Hour Day)",
      city: "Delhi NCR",
      area: "Saket, South Delhi",
      scheduledDate: "Tomorrow • 09:00 AM - 05:00 PM",
      amount: 850,
      assignedProId: "",
    },
  ]);

  const [message, setMessage] = useState<string | null>(null);

  const handleAssign = (jobId: string, proId: string, proName: string) => {
    if (!proId) return;
    setUnassignedJobs(unassignedJobs.filter((j) => j.id !== jobId));
    setMessage(`Booking dispatched! ${proName} assigned. SMS notification sent to both.`);
    setTimeout(() => setMessage(null), 4000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Manual Dispatch & Assignments Console</h1>
          <p className="text-xs text-slate-500">
            Manually match and assign available verified service providers to pending customer requests.
          </p>
        </div>
        <span className="text-xs font-bold text-brand-800 bg-brand-50 border border-brand-200 px-3 py-1.5 rounded-full self-start">
          {unassignedJobs.length} Orders Awaiting Dispatch
        </span>
      </div>

      {message && (
        <div className="flex items-center gap-2 p-3.5 rounded-2xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold animate-in fade-in">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      <div className="space-y-4">
        {unassignedJobs.map((job) => (
          <div
            key={job.id}
            className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-navy-950 text-sm">{job.code}</span>
                <Badge variant="warning">Needs Provider Assignment</Badge>
              </div>
              <span className="text-xs text-slate-400 font-medium">{job.scheduledDate}</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-6 space-y-1 text-xs">
                <h3 className="text-base font-bold text-navy-950">{job.service}</h3>
                <p className="text-slate-600">Customer: <span className="font-semibold">{job.customerName}</span> ({job.phone})</p>
                <p className="text-slate-500 flex items-center gap-1">
                  <MapPin className="h-3 w-3 text-brand-600" />
                  {job.area}, {job.city}
                </p>
                <div className="pt-1">
                  <span className="text-sm font-black text-navy-950">{formatCurrency(job.amount)}</span>
                </div>
              </div>

              <div className="md:col-span-6 flex flex-col sm:flex-row items-center gap-2">
                <select
                  value={job.assignedProId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setUnassignedJobs(
                      unassignedJobs.map((j) =>
                        j.id === job.id ? { ...j, assignedProId: val } : j
                      )
                    );
                  }}
                  className="w-full h-11 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-navy-950 focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">-- Select Available Pro --</option>
                  {VERIFIED_PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.trade}) • {p.city} • ★ {p.rating}
                    </option>
                  ))}
                </select>

                <Button
                  onClick={() => {
                    const match = VERIFIED_PROVIDERS.find((p) => p.id === job.assignedProId);
                    if (match) handleAssign(job.id, match.id, match.name);
                  }}
                  disabled={!job.assignedProId}
                  variant="secondary"
                  size="md"
                  className="w-full sm:w-auto font-bold rounded-xl gap-1.5 shrink-0 shadow-glow"
                >
                  <Send className="h-4 w-4" />
                  <span>Assign Pro</span>
                </Button>
              </div>
            </div>
          </div>
        ))}

        {unassignedJobs.length === 0 && (
          <div className="text-center py-16 bg-white rounded-3xl border border-slate-200 p-8 space-y-3">
            <CheckCircle2 className="h-10 w-10 text-emerald-600 mx-auto" />
            <h3 className="text-base font-bold text-navy-950">Zero Unassigned Orders</h3>
            <p className="text-xs text-slate-500">All customer requests have been successfully matched to service professionals.</p>
          </div>
        )}
      </div>
    </div>
  );
}
