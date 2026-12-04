"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  User,
  Phone,
  Calendar,
  Camera,
  ArrowRight,
  ShieldCheck,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function ProviderRegisterStep2() {
  const router = useRouter();
  const { t } = useLanguage();

  const [fullName, setFullName] = useState("");
  const [fatherName, setFatherName] = useState("");
  const [dob, setDob] = useState("");
  const [gender, setGender] = useState("Male");
  const [emergencyPhone, setEmergencyPhone] = useState("");
  const [hasPhoto, setHasPhoto] = useState(false);

  const handleNext = (e: React.FormEvent) => {
    e.preventDefault();
    router.push("/provider/register/skills");
  };

  return (
    <div className="min-h-screen bg-orange-50/40 py-12 px-4 sm:px-6">
      <div className="mx-auto max-w-xl space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-700 bg-brand-100 px-3 py-1 rounded-full border border-brand-200">
            <User className="h-3.5 w-3.5" />
            <span>{t("Step 2 of 5: Personal Details", "चरण 2 / 5: व्यक्तिगत जानकारी")}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight">
            {t("Your Identity & Contact", "आपकी पहचान व विवरण")}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              "Please provide your exact name as printed on your government Aadhaar card.",
              "कृपया आधार कार्ड के अनुसार सटीक नाम दर्ज करें।"
            )}
          </p>
        </div>

        <form onSubmit={handleNext} className="rounded-3xl border border-orange-200/80 bg-white p-6 sm:p-8 shadow-floating space-y-5">
          {/* Profile Selfie Card */}
          <div className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50 text-center space-y-2">
            <div className="h-16 w-16 rounded-full bg-brand-100 text-brand-600 flex items-center justify-center">
              <Camera className="h-8 w-8" />
            </div>
            <div>
              <span className="text-xs font-bold text-navy-950 block">
                {t("Upload Profile Photo / Selfie", "प्रोफाइल फोटो / सेल्फी अपलोड करें")}
              </span>
              <span className="text-[10px] text-slate-500">
                {t("Clear frontal face photo for customer verification", "स्पष्ट चेहरा ताकि ग्राहक पहचान सकें")}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setHasPhoto(true)}
              className="text-xs font-bold text-brand-600 hover:underline"
            >
              {hasPhoto ? "✓ Photo uploaded" : "+ Take Photo / Upload"}
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {t("Full Name (as per Aadhaar)", "पूरा नाम (आधार के अनुसार)")}
              </label>
              <Input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Ramesh Kumar Sharma"
                required
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {t("Father's / Guardian's Name", "पिता अथवा अभिभावक का नाम")}
              </label>
              <Input
                value={fatherName}
                onChange={(e) => setFatherName(e.target.value)}
                placeholder="e.g. Shri Shyam Lal Sharma"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {t("Date of Birth", "जन्म तिथि")}
                </label>
                <Input
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  {t("Gender", "लिंग")}
                </label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs text-navy-950 font-medium focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="Male">Male (पुरुष)</option>
                  <option value="Female">Female (महिला)</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                {t("Emergency Family Contact Number", "आपातकालीन सम्पर्क नंबर")}
              </label>
              <Input
                type="tel"
                maxLength={10}
                value={emergencyPhone}
                onChange={(e) => setEmergencyPhone(e.target.value.replace(/\D/g, ""))}
                placeholder="Family member phone number"
                required
              />
            </div>
          </div>

          <Button
            type="submit"
            variant="secondary"
            size="lg"
            className="w-full font-bold rounded-2xl gap-2 shadow-glow"
          >
            <span>{t("Proceed to Skills & Services", "हुनर व सेवा विवरण पर बढ़ें")}</span>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}
