"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RotateCcw,
  ShieldAlert,
  MessageSquare,
  ArrowRight,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

export default function AdminComplaintsPage() {
  const [complaints, setComplaints] = useState([
    {
      id: "tkt-501",
      bookingCode: "KC-89195",
      customer: "Kavita Singhal",
      phone: "+91 98112 00998",
      provider: "Mohd. Rafiq (Plumber)",
      issue: "Tap joint started leaking again within 2 days after completion.",
      category: "Warranty Re-work",
      priority: "HIGH",
      status: "OPEN",
      filedAt: "Today, 09:15 AM",
    },
    {
      id: "tkt-502",
      bookingCode: "KC-89150",
      customer: "Alok Nanda",
      phone: "+91 98223 11223",
      provider: "Dinesh Kumar (Painter)",
      issue: "Technician arrived 40 minutes late without informing beforehand.",
      category: "Punctuality / Delay",
      priority: "MEDIUM",
      status: "RESOLVED",
      filedAt: "14 Nov 2026",
    },
  ]);

  const [notice, setNotice] = useState<string | null>(null);

  const resolveTicket = (id: string, actionType: string) => {
    setComplaints(
      complaints.map((c) =>
        c.id === id ? { ...c, status: "RESOLVED" } : c
      )
    );
    setNotice(`Ticket ${id} resolved via: ${actionType}`);
    setTimeout(() => setNotice(null), 4000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Customer Grievance & Dispute Redressal</h1>
          <p className="text-xs text-slate-500">
            Audit customer complaints, dispatch 7-day warranty re-work technicians, and process dispute settlements.
          </p>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 className="h-4 w-4" />
          <span>{notice}</span>
        </div>
      )}

      <div className="space-y-4">
        {complaints.map((ticket) => (
          <div
            key={ticket.id}
            className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-navy-950 text-sm">{ticket.id}</span>
                <span className="text-xs text-slate-400 font-mono">({ticket.bookingCode})</span>
                <Badge variant={ticket.priority === "HIGH" ? "danger" : "warning"} size="sm">
                  {ticket.priority} PRIORITY
                </Badge>
              </div>
              <Badge variant={ticket.status === "RESOLVED" ? "success" : "danger"} size="sm">
                {ticket.status}
              </Badge>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-8 space-y-2 text-xs">
                <div>
                  <span className="font-bold text-navy-950 text-sm">{ticket.customer}</span>
                  <span className="text-slate-400 ml-2 font-mono">{ticket.phone}</span>
                </div>
                <p className="text-slate-700 bg-red-50/60 p-3 rounded-2xl border border-red-100 italic">
                  &ldquo;{ticket.issue}&rdquo;
                </p>
                <div className="flex items-center gap-3 text-slate-500">
                  <span>Assigned Pro: <strong className="text-navy-950">{ticket.provider}</strong></span>
                  <span>•</span>
                  <span>Category: <strong>{ticket.category}</strong></span>
                </div>
              </div>

              <div className="md:col-span-4 flex flex-col sm:items-end gap-2 pt-3 md:pt-0 border-t md:border-t-0 border-slate-100">
                {ticket.status === "OPEN" ? (
                  <>
                    <Button
                      onClick={() => resolveTicket(ticket.id, "Free 7-Day Warranty Re-work dispatched")}
                      variant="secondary"
                      size="sm"
                      className="w-full sm:w-auto font-bold rounded-xl gap-1.5 shadow-glow"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Dispatch Free Re-work</span>
                    </Button>
                    <Button
                      onClick={() => resolveTicket(ticket.id, "Customer refund processed")}
                      variant="outline"
                      size="sm"
                      className="w-full sm:w-auto font-bold rounded-xl text-red-600 hover:bg-red-50 border-red-200"
                    >
                      Issue Full Refund
                    </Button>
                  </>
                ) : (
                  <span className="text-emerald-600 font-bold text-xs">Case Closed & Satisfied ✓</span>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
