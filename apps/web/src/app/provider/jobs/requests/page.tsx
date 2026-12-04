"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BellRing,
  Clock,
  MapPin,
  Check,
  X,
  ShieldCheck,
  Coins,
  ArrowRight,
  CheckCircle2,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { ProviderNav } from "@/components/provider/ProviderNav";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

export default function ProviderJobRequestsPage() {
  const router = useRouter();
  const { t } = useLanguage();

  const [requests, setRequests] = useState([
    {
      id: "req-1",
      code: "KC-89214",
      serviceName: "Tap Repair & Leakage Fixing",
      serviceNameHi: "नल रिपेयर एवं लीकेज समाधान",
      customerName: "Pooja D.",
      area: "Andheri West, Mumbai",
      distanceKm: 2.1,
      scheduledTime: "Today • 02:00 PM - 04:00 PM",
      estimatedPayout: 200,
      customerNotes: "Bathroom flush valve dripping rapidly, please bring spare washers.",
      expiresInSeconds: 145,
    },
    {
      id: "req-2",
      code: "KC-89219",
      serviceName: "Master Mistri & 1 Helper (8 Hours)",
      serviceNameHi: "मास्टर राजमिस्त्री एवं 1 मजदूर",
      customerName: "Sanjay R.",
      area: "Juhu Tara Road, Mumbai",
      distanceKm: 4.3,
      scheduledTime: "Tomorrow • 09:00 AM - 05:00 PM",
      estimatedPayout: 1400,
      customerNotes: "Balcony brick boundary repair and plastering work.",
      expiresInSeconds: 310,
    },
  ]);

  const handleAccept = (reqId: string) => {
    setRequests(requests.filter((r) => r.id !== reqId));
    router.push("/provider/jobs/active");
  };

  const handleDecline = (reqId: string) => {
    setRequests(requests.filter((r) => r.id !== reqId));
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <ProviderNav />

      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-black text-navy-950">
              {t("Incoming Job Requests / Leads", "नये काम के अनुरोध (लीड्स)")}
            </h1>
            <p className="text-xs text-slate-500">
              {t(
                "Accept within the countdown timer to claim the lead and start transit.",
                "समय समाप्त होने से पूर्व काम स्वीकार करें।"
              )}
            </p>
          </div>
          <span className="text-xs font-bold text-brand-700 bg-brand-50 border border-brand-200 px-3 py-1 rounded-full self-start">
            {requests.length} {t("Active Leads Available", "काम उपलब्ध")}
          </span>
        </div>

        <div className="space-y-4">
          {requests.map((req) => (
            <div
              key={req.id}
              className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card hover:shadow-floating transition-all space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-bold text-navy-950">{req.code}</span>
                  <Badge variant="secondary" size="sm">
                    {req.distanceKm} km {t("away", "दूर")}
                  </Badge>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-red-600 bg-red-50 px-2.5 py-1 rounded-full">
                  <Clock className="h-3.5 w-3.5" />
                  <span>{t("Expiring soon", "समय समाप्त हो रहा है")}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                <div className="md:col-span-8 space-y-1.5 text-xs">
                  <h3 className="text-base font-bold text-navy-950">
                    {req.serviceName}
                  </h3>
                  <div className="flex items-center gap-2 text-slate-500">
                    <MapPin className="h-3.5 w-3.5 text-brand-600 shrink-0" />
                    <span>{req.area} (Customer: {req.customerName})</span>
                  </div>
                  <div className="flex items-center gap-2 text-slate-500">
                    <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span>{req.scheduledTime}</span>
                  </div>
                  {req.customerNotes && (
                    <p className="bg-slate-50 p-2.5 rounded-xl text-slate-700 italic border border-slate-100 mt-2">
                      &ldquo;{req.customerNotes}&rdquo;
                    </p>
                  )}
                </div>

                <div className="md:col-span-4 flex flex-col sm:items-end justify-between gap-3 pt-3 md:pt-0 border-t md:border-t-0 border-slate-100">
                  <div className="text-left sm:text-right">
                    <span className="text-[10px] text-slate-400 block font-medium">
                      {t("Your Net Payout", "आपकी शुद्ध कमाई")}
                    </span>
                    <span className="text-xl font-black text-emerald-600">
                      {formatCurrency(req.estimatedPayout)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    <button
                      onClick={() => handleDecline(req.id)}
                      className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-100"
                    >
                      {t("Decline", "अस्वीकार")}
                    </button>
                    <Button
                      onClick={() => handleAccept(req.id)}
                      variant="secondary"
                      size="md"
                      className="flex-1 sm:flex-initial font-bold rounded-xl gap-1 shadow-glow"
                    >
                      <Check className="h-4 w-4" />
                      <span>{t("Accept Job", "स्वीकार करें")}</span>
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ))}

          {requests.length === 0 && (
            <div className="text-center py-16 bg-white rounded-3xl border border-slate-200 p-8 space-y-3">
              <CheckCircle2 className="h-10 w-10 text-emerald-600 mx-auto" />
              <h3 className="text-base font-bold text-navy-950">
                {t("No pending leads right now", "फिलहाल कोई नया लीड लंबित नहीं है")}
              </h3>
              <p className="text-xs text-slate-500">
                {t(
                  "Keep your availability switch ONLINE. New customer orders will ring here.",
                  "अपनी ड्यूटी चालू रखें। नये ऑर्डर आते ही यहां घंटी बजेगी।"
                )}
              </p>
              <Link href="/provider/dashboard">
                <Button variant="outline" size="sm">Back to Dashboard</Button>
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
