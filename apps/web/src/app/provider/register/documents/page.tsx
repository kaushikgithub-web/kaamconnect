"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  FileText,
  UploadCloud,
  CheckCircle2,
  ShieldCheck,
  Lock,
  ArrowRight,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function ProviderRegisterStep4() {
  const router = useRouter();
  const { t } = useLanguage();

  const [aadhaarNumber, setAadhaarNumber] = useState("");
  const [frontUploaded, setFrontUploaded] = useState(false);
  const [backUploaded, setBackUploaded] = useState(false);
  const [panNumber, setPanNumber] = useState("");

  const handleNext = (e: React.FormEvent) => {
    e.preventDefault();
    router.push("/provider/register/location");
  };

  return (
    <div className="min-h-screen bg-orange-50/40 py-12 px-4 sm:px-6">
      <div className="mx-auto max-w-xl space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-700 bg-brand-100 px-3 py-1 rounded-full border border-brand-200">
            <FileText className="h-3.5 w-3.5" />
            <span>{t("Step 4 of 5: Document KYC", "चरण 4 / 5: आधार व दस्तावेज")}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight">
            {t("Government KYC Verification", "सरकारी पहचान पत्र सत्यापन")}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              "Mandatory for getting verified badge and customer trust. Takes less than 2 minutes.",
              "सत्यापित बैच एवं ग्राहकों का भरोसा पाने हेतु अनिवार्य।"
            )}
          </p>
        </div>

        <form onSubmit={handleNext} className="rounded-3xl border border-orange-200/80 bg-white p-6 sm:p-8 shadow-floating space-y-5">
          {/* Aadhaar Input */}
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">
              {t("Aadhaar Card Number (12 Digits)", "12 अंकों का आधार कार्ड नंबर")}
            </label>
            <Input
              type="text"
              maxLength={12}
              value={aadhaarNumber}
              onChange={(e) => setAadhaarNumber(e.target.value.replace(/\D/g, ""))}
              placeholder="1234 5678 9012"
              className="text-base font-bold tracking-widest"
              required
            />
          </div>

          {/* Aadhaar Front & Back Upload Boxes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50 text-center space-y-2">
              <UploadCloud className="h-8 w-8 text-brand-600" />
              <span className="text-xs font-bold text-navy-950 block">
                {t("Aadhaar Front Photo", "आधार कार्ड सामने का फोटो")}
              </span>
              <button
                type="button"
                onClick={() => setFrontUploaded(true)}
                className="text-xs font-bold text-brand-600 hover:underline"
              >
                {frontUploaded ? "✓ Front Uploaded" : "+ Choose File"}
              </button>
            </div>

            <div className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50 text-center space-y-2">
              <UploadCloud className="h-8 w-8 text-brand-600" />
              <span className="text-xs font-bold text-navy-950 block">
                {t("Aadhaar Back Photo", "आधार कार्ड पीछे का फोटो")}
              </span>
              <button
                type="button"
                onClick={() => setBackUploaded(true)}
                className="text-xs font-bold text-brand-600 hover:underline"
              >
                {backUploaded ? "✓ Back Uploaded" : "+ Choose File"}
              </button>
            </div>
          </div>

          {/* PAN Card (Optional) */}
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">
              {t("PAN Card / Voter ID (Optional for fast payout limits)", "पैन कार्ड / वोटर आईडी (वैकल्पिक)")}
            </label>
            <Input
              type="text"
              maxLength={10}
              value={panNumber}
              onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
              placeholder="ABCDE1234F"
            />
          </div>

          {/* Privacy Security Note */}
          <div className="flex items-center gap-2 p-3 rounded-2xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
            <Lock className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>
              {t(
                "Your documents are securely encrypted. Only authorized KaamConnect verification officers review your ID.",
                "आपके दस्तावेज सुरक्षित हैं। केवल अधिकृत वेरिफिकेशन अधिकारी ही इसे देख सकते हैं।"
              )}
            </span>
          </div>

          <Button
            type="submit"
            variant="secondary"
            size="lg"
            className="w-full font-bold rounded-2xl gap-2 shadow-glow"
          >
            <span>{t("Proceed to Service Location", "कार्य क्षेत्र विवरण पर बढ़ें")}</span>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}
