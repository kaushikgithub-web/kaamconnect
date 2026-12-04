"use client";

import React, { useState } from "react";
import {
  ShieldCheck,
  Check,
  X,
  FileText,
  AlertCircle,
  Eye,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

export default function AdminVerificationPage() {
  const [queue, setQueue] = useState([
    {
      id: "kyc-1",
      providerName: "Jagdish Prasad Yadav",
      phone: "+91 97110 54321",
      trade: "Master Mason / Mistri",
      city: "Delhi NCR (Dwarka)",
      aadhaarMasked: "XXXX-XXXX-4819",
      experienceYears: 14,
      dailyRate: 900,
      appliedAt: "Today, 10:15 AM",
      frontImage: "https://images.unsplash.com/photo-1541888946425-d0fbb186f5f7?auto=format&fit=crop&w=400&q=80",
      backImage: "https://images.unsplash.com/photo-1589939705384-5185137a7f0f?auto=format&fit=crop&w=400&q=80",
      status: "PENDING",
    },
    {
      id: "kyc-2",
      providerName: "Sunil Kumar Meena",
      phone: "+91 98221 67890",
      trade: "Electrician",
      city: "Jaipur (Mansarovar)",
      aadhaarMasked: "XXXX-XXXX-8210",
      experienceYears: 8,
      dailyRate: 950,
      appliedAt: "Yesterday, 04:30 PM",
      frontImage: "https://images.unsplash.com/photo-1621905251189-08b45d6a269e?auto=format&fit=crop&w=400&q=80",
      backImage: "https://images.unsplash.com/photo-1585704032915-c3400ca199e7?auto=format&fit=crop&w=400&q=80",
      status: "PENDING",
    },
  ]);

  const [notification, setNotification] = useState<string | null>(null);

  const handleApprove = (id: string, name: string) => {
    setQueue(queue.filter((q) => q.id !== id));
    setNotification(`Partner ${name} successfully approved! Verified digital badge issued.`);
    setTimeout(() => setNotification(null), 4000);
  };

  const handleReject = (id: string, name: string) => {
    setQueue(queue.filter((q) => q.id !== id));
    setNotification(`Partner ${name} rejected. Re-upload request sent via SMS.`);
    setTimeout(() => setNotification(null), 4000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Provider KYC Verification Queue</h1>
          <p className="text-xs text-slate-500">
            Review government Aadhaar documents, trade certificates, and approve/reject partner onboarding applications.
          </p>
        </div>
        <span className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-full self-start">
          {queue.length} Pending Approvals
        </span>
      </div>

      {notification && (
        <div className="flex items-center gap-2 p-3.5 rounded-2xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold animate-in fade-in">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notification}</span>
        </div>
      )}

      <div className="space-y-6">
        {queue.map((item) => (
          <div
            key={item.id}
            className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-bold text-navy-950">{item.providerName}</h3>
                  <Badge variant="warning" size="sm">KYC Pending Review</Badge>
                </div>
                <span className="text-xs text-brand-600 font-semibold">{item.trade}</span>
              </div>
              <span className="text-xs text-slate-400">Applied: {item.appliedAt}</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="space-y-1">
                <span className="text-slate-400 font-semibold uppercase text-[10px]">Contact Info</span>
                <p className="font-mono text-slate-700">{item.phone}</p>
                <p className="text-slate-600">{item.city}</p>
              </div>

              <div className="space-y-1">
                <span className="text-slate-400 font-semibold uppercase text-[10px]">Government ID</span>
                <p className="font-mono font-bold text-navy-950">Aadhaar: {item.aadhaarMasked}</p>
                <span className="text-[10px] text-emerald-600 font-bold">12-Digit Format Valid</span>
              </div>

              <div className="space-y-1">
                <span className="text-slate-400 font-semibold uppercase text-[10px]">Work Expectations</span>
                <p className="font-bold text-navy-950">₹{item.dailyRate} / Day Rate</p>
                <span className="text-slate-600">{item.experienceYears} Years Field Experience</span>
              </div>
            </div>

            {/* Document Previews */}
            <div className="space-y-2">
              <span className="text-xs font-bold text-slate-700 block">Uploaded Aadhaar Proofs</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-2 space-y-1.5">
                  <span className="text-[10px] font-bold text-slate-500 uppercase px-1">Front ID</span>
                  <div className="h-44 w-full rounded-xl overflow-hidden bg-slate-200">
                    <img src={item.frontImage} alt="Front ID" className="h-full w-full object-cover" />
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-2 space-y-1.5">
                  <span className="text-[10px] font-bold text-slate-500 uppercase px-1">Back Address Proof</span>
                  <div className="h-44 w-full rounded-xl overflow-hidden bg-slate-200">
                    <img src={item.backImage} alt="Back ID" className="h-full w-full object-cover" />
                  </div>
                </div>
              </div>
            </div>

            {/* Approve / Reject Actions */}
            <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
              <Button
                onClick={() => handleReject(item.id, item.providerName)}
                variant="outline"
                size="md"
                className="font-bold rounded-xl text-red-600 hover:bg-red-50 border-red-200 gap-1.5"
              >
                <X className="h-4 w-4" />
                <span>Reject & Request Re-upload</span>
              </Button>

              <Button
                onClick={() => handleApprove(item.id, item.providerName)}
                variant="success"
                size="md"
                className="font-bold rounded-xl gap-1.5 shadow-subtle"
              >
                <Check className="h-4 w-4" />
                <span>Approve Provider & Verify</span>
              </Button>
            </div>
          </div>
        ))}

        {queue.length === 0 && (
          <div className="text-center py-16 bg-white rounded-3xl border border-slate-200 p-8 space-y-3">
            <CheckCircle2 className="h-10 w-10 text-emerald-600 mx-auto" />
            <h3 className="text-base font-bold text-navy-950">Verification Queue is Clear</h3>
            <p className="text-xs text-slate-500">All registered provider documents have been audited and verified.</p>
          </div>
        )}
      </div>
    </div>
  );
}
