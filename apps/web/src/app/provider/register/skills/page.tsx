"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Wrench,
  Award,
  Coins,
  CheckSquare,
  ArrowRight,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function ProviderRegisterStep3() {
  const router = useRouter();
  const { t } = useLanguage();

  const [experience, setExperience] = useState("5-10");
  const [dailyRate, setDailyRate] = useState("850");
  const [hasTools, setHasTools] = useState(true);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([
    "Leakage Repair",
    "Pipe Fitting",
  ]);

  const skillOptions = [
    "Leakage Repair",
    "Pipe Fitting (CPVC/GI)",
    "Water Tank Cleaning",
    "Motor & Pump Repair",
    "Bathroom Sanitary Fitting",
    "Concealed Flush Valve",
    "Geyser Installation",
  ];

  const toggleSkill = (skill: string) => {
    if (selectedSkills.includes(skill)) {
      setSelectedSkills(selectedSkills.filter((s) => s !== skill));
    } else {
      setSelectedSkills([...selectedSkills, skill]);
    }
  };

  const handleNext = (e: React.FormEvent) => {
    e.preventDefault();
    router.push("/provider/register/documents");
  };

  return (
    <div className="min-h-screen bg-orange-50/40 py-12 px-4 sm:px-6">
      <div className="mx-auto max-w-xl space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-700 bg-brand-100 px-3 py-1 rounded-full border border-brand-200">
            <Wrench className="h-3.5 w-3.5" />
            <span>{t("Step 3 of 5: Skills & Pricing", "चरण 3 / 5: काम व दर विवरण")}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight">
            {t("Your Trade Skills & Rates", "आपका अनुभव एवं मजदूरी दर")}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              "Set your expected daily earnings and specify the exact repairs you can perform.",
              "अपनी अपेक्षित दैनिक मजदूरी एवं काम का प्रकार चुनें।"
            )}
          </p>
        </div>

        <form onSubmit={handleNext} className="rounded-3xl border border-orange-200/80 bg-white p-6 sm:p-8 shadow-floating space-y-5">
          {/* Experience Years */}
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-2">
              {t("Years of Professional Experience", "काम का कुल अनुभव")}
            </label>
            <div className="grid grid-cols-4 gap-2">
              {[
                { id: "1-3", label: "1-3 Yrs" },
                { id: "3-5", label: "3-5 Yrs" },
                { id: "5-10", label: "5-10 Yrs" },
                { id: "10+", label: "10+ Yrs" },
              ].map((item) => (
                <button
                  type="button"
                  key={item.id}
                  onClick={() => setExperience(item.id)}
                  className={`p-2.5 rounded-xl border text-xs font-bold transition ${
                    experience === item.id
                      ? "border-brand-500 bg-brand-50 text-brand-800 shadow-sm"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Expected Daily Rate */}
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">
              {t("Expected Daily Wage Rate (₹ / 8 Hours)", "अपेक्षित दैनिक मजदूरी (₹ / 8 घंटे)")}
            </label>
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-500 text-sm">₹</span>
              <Input
                type="number"
                value={dailyRate}
                onChange={(e) => setDailyRate(e.target.value)}
                placeholder="850"
                className="font-bold text-base"
                required
              />
            </div>
            <span className="text-[10px] text-slate-400 mt-1 block">
              {t("Standard platform recommended rate: ₹750 - ₹1,000 / day", "मानक अनुशंसित दर: ₹750 - ₹1,000 / दिन")}
            </span>
          </div>

          {/* Sub-skills Checklist */}
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-2">
              {t("Select Specific Tasks You Excel At", "विशिष्ट कार्य जिनका अच्छा अनुभव है")}
            </label>
            <div className="space-y-2">
              {skillOptions.map((skill) => {
                const isSelected = selectedSkills.includes(skill);
                return (
                  <button
                    type="button"
                    key={skill}
                    onClick={() => toggleSkill(skill)}
                    className={`flex items-center justify-between w-full p-3 rounded-xl border text-xs text-left transition ${
                      isSelected
                        ? "border-brand-500 bg-brand-50/60 text-brand-950 font-bold"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span>{skill}</span>
                    <div
                      className={`h-4 w-4 rounded flex items-center justify-center border ${
                        isSelected ? "bg-brand-600 border-brand-600 text-white" : "border-slate-300"
                      }`}
                    >
                      {isSelected && <CheckSquare className="h-3.5 w-3.5" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Toolkit Confirmation */}
          <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs">
            <span className="font-semibold text-slate-800">
              {t("Do you carry your own standard tools?", "क्या आपके पास अपने औजार/टूलकिट हैं?")}
            </span>
            <input
              type="checkbox"
              checked={hasTools}
              onChange={(e) => setHasTools(e.target.checked)}
              className="h-4 w-4 text-brand-600 rounded"
            />
          </div>

          <Button
            type="submit"
            variant="secondary"
            size="lg"
            className="w-full font-bold rounded-2xl gap-2 shadow-glow"
          >
            <span>{t("Proceed to Document Upload", "दस्तावेज सत्यापन पर बढ़ें")}</span>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}
