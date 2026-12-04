"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  MapPin,
  Compass,
  CheckCircle2,
  Navigation,
  ArrowRight,
  Sparkles,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { CITY_HUBS } from "@/lib/constants";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function ProviderRegisterStep5() {
  const router = useRouter();
  const { t } = useLanguage();

  const [cityId, setCityId] = useState(CITY_HUBS[0].id);
  const [radiusKm, setRadiusKm] = useState(10);
  const [homeArea, setHomeArea] = useState("");
  const [vehicle, setVehicle] = useState("Motorcycle / Scooter");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setTimeout(() => {
      setIsSubmitting(false);
      router.push("/provider/dashboard?onboarding=complete");
    }, 800);
  };

  return (
    <div className="min-h-screen bg-orange-50/40 py-12 px-4 sm:px-6">
      <div className="mx-auto max-w-xl space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-700 bg-brand-100 px-3 py-1 rounded-full border border-brand-200">
            <Compass className="h-3.5 w-3.5" />
            <span>{t("Step 5 of 5: Work Location", "चरण 5 / 5: कार्य क्षेत्र")}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight">
            {t("Where do you want to work?", "आप किस क्षेत्र में काम करना चाहते हैं?")}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              "Receive nearby customer job alerts matched within your preferred radius.",
              "अपनी सुविधा अनुसार दूरी तय करें ताकि नजदीकी काम मिल सके।"
            )}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="rounded-3xl border border-orange-200/80 bg-white p-6 sm:p-8 shadow-floating space-y-5">
          {/* City Hub Selection */}
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1.5">
              {t("Primary City Hub", "मुख्य शहर")}
            </label>
            <select
              value={cityId}
              onChange={(e) => setCityId(e.target.value)}
              className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-navy-950 focus:outline-none focus:ring-2 focus:ring-primary"
            >
              {CITY_HUBS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.nameHi})
                </option>
              ))}
            </select>
          </div>

          {/* Home Locality */}
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">
              {t("Your Home Locality / Area / Colony", "आपका निवास स्थान / इलाका")}
            </label>
            <Input
              value={homeArea}
              onChange={(e) => setHomeArea(e.target.value)}
              placeholder="e.g. Uttam Nagar, West Delhi"
              icon={<MapPin className="h-4 w-4" />}
              required
            />
          </div>

          {/* Work Radius */}
          <div>
            <div className="flex justify-between items-center mb-1.5 text-xs">
              <span className="font-semibold text-slate-700">
                {t("Preferred Work Travel Radius", "अधिकतम कार्य दूरी")}
              </span>
              <span className="font-black text-brand-600">{radiusKm} km</span>
            </div>
            <input
              type="range"
              min={3}
              max={25}
              step={1}
              value={radiusKm}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
              className="w-full accent-brand-500 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-slate-400 mt-1">
              <span>3 km (Walking / Cycle)</span>
              <span>10 km (Scooter)</span>
              <span>25 km (Full Metro)</span>
            </div>
          </div>

          {/* Mode of Transport */}
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1.5">
              {t("Mode of Transport", "आवागमन का साधन")}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {["Motorcycle / Scooter", "Bicycle (साइकिल)", "Public Metro/Bus", "Walking (पैदल)"].map(
                (v) => (
                  <button
                    type="button"
                    key={v}
                    onClick={() => setVehicle(v)}
                    className={`p-3 rounded-xl border text-xs font-semibold text-left transition ${
                      vehicle === v
                        ? "border-brand-500 bg-brand-50 text-brand-900 font-bold"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {v}
                  </button>
                )
              )}
            </div>
          </div>

          <Button
            type="submit"
            variant="secondary"
            size="lg"
            className="w-full font-bold rounded-2xl gap-2 shadow-glow"
            isLoading={isSubmitting}
          >
            <span>{t("Submit Application & Open Dashboard", "आवेदन जमा करें व डैशबोर्ड खोलें")}</span>
            <CheckCircle2 className="h-4 w-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}
