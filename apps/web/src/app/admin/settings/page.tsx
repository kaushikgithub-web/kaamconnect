"use client";

import React, { useState } from "react";
import {
  Settings,
  ShieldCheck,
  Key,
  Phone,
  Mail,
  Lock,
  Save,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function AdminSettingsPage() {
  const [appName, setAppName] = useState("KaamConnect");
  const [supportPhone, setSupportPhone] = useState("1800-123-5226");
  const [supportEmail, setSupportEmail] = useState("support@kaamconnect.in");
  const [grievanceOfficer, setGrievanceOfficer] = useState("Amitava Sengupta (VP Legal)");
  const [saved, setSaved] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-black text-navy-950">Platform Global Settings & Integrations</h1>
        <p className="text-xs text-slate-500">
          Manage brand configuration, SMS OTP gateways, Razorpay keys, and statutory grievance officer compliance.
        </p>
      </div>

      {saved && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 className="h-4 w-4" />
          <span>System configuration successfully updated.</span>
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Marketplace Identity */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <h3 className="text-sm font-bold text-navy-950 border-b border-slate-100 pb-3 flex items-center gap-2">
            <Settings className="h-4 w-4 text-brand-600" />
            <span>Marketplace Identity & Support</span>
          </h3>

          <div className="space-y-3">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Platform Brand Name</label>
              <Input value={appName} onChange={(e) => setAppName(e.target.value)} required />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Toll-Free Customer Care Number</label>
              <Input value={supportPhone} onChange={(e) => setSupportPhone(e.target.value)} required />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Support Email Desk</label>
              <Input value={supportEmail} onChange={(e) => setSupportEmail(e.target.value)} required />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">Appointed Grievance Officer</label>
              <Input value={grievanceOfficer} onChange={(e) => setGrievanceOfficer(e.target.value)} required />
            </div>
          </div>
        </div>

        {/* API Credentials & Security */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <h3 className="text-sm font-bold text-navy-950 border-b border-slate-100 pb-3 flex items-center gap-2">
            <Key className="h-4 w-4 text-amber-500" />
            <span>Gateway Credentials (Environment Scoped)</span>
          </h3>

          <div className="space-y-3 text-xs">
            <div>
              <label className="font-semibold text-slate-700 block mb-1">Razorpay Key ID</label>
              <Input value="rzp_test_98214KaamConnect" disabled className="bg-slate-50 font-mono" />
            </div>

            <div>
              <label className="font-semibold text-slate-700 block mb-1">Cloudinary Cloud Storage</label>
              <Input value="kaamconnect-prod-assets" disabled className="bg-slate-50 font-mono" />
            </div>

            <div className="p-3.5 rounded-2xl bg-amber-50/60 border border-amber-200 text-amber-900 space-y-1">
              <span className="font-bold flex items-center gap-1">
                <Lock className="h-3.5 w-3.5" />
                <span>Security Protected</span>
              </span>
              <p className="text-[11px] leading-relaxed">
                Secret keys are secured in backend server-side environment variables (.env) and never exposed to the frontend bundle.
              </p>
            </div>

            <Button type="submit" variant="default" size="lg" className="w-full font-bold rounded-2xl gap-2 mt-4">
              <Save className="h-4 w-4" />
              <span>Save System Settings</span>
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
