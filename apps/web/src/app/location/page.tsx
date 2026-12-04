"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  MapPin,
  Crosshair,
  CheckCircle2,
  ShieldCheck,
  Search,
  ArrowRight,
  Sparkles,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useLocation } from "@/context/LocationContext";
import { CITY_HUBS } from "@/lib/constants";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function LocationSelectionPage() {
  const router = useRouter();
  const { t, language } = useLanguage();
  const { selectedCity, setSelectedCity, pincode, setPincode, isDetecting, detectLocation } =
    useLocation();

  const [inputPincode, setInputPincode] = useState(pincode);
  const [pinStatus, setPinStatus] = useState<string | null>(null);

  const checkPincode = (e: React.FormEvent) => {
    e.preventDefault();
    if (inputPincode.length === 6) {
      setPincode(inputPincode);
      setPinStatus(
        t(
          `Service is live in ${inputPincode}! Over 150+ verified professionals available in 45 mins.`,
          `पिनकोड ${inputPincode} में सेवा सक्रिय है! 150+ सत्यापित कारीगर 45 मिनट में उपलब्ध।`
        )
      );
    } else {
      setPinStatus(
        t(
          "Please enter a valid 6-digit Indian postal code.",
          "कृपया 6 अंकों का मान्य पिनकोड दर्ज करें।"
        )
      );
    }
  };

  const handleCitySelect = (city: any) => {
    setSelectedCity(city);
    setInputPincode(city.pincodes[0]);
    setPincode(city.pincodes[0]);
    setPinStatus(
      t(
        `Selected ${city.name}. Doorstep services active across all sectors.`,
        `${city.name} चुना गया। सभी क्षेत्रों में सेवाएं सक्रिय हैं।`
      )
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 py-12">
      <div className="mx-auto max-w-2xl px-4 sm:px-6 space-y-8">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-600 bg-brand-50 px-3 py-1 rounded-full border border-brand-200">
            <MapPin className="h-3.5 w-3.5" />
            <span>{t("Hyperlocal Hub Selection", "स्थान व शहर चयन")}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight">
            {t("Where do you need service?", "सेवा कहां चाहिए?")}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              "Select your city or enter your 6-digit pincode for instant technician availability.",
              "तुरंत कारीगर उपलब्धता हेतु अपना शहर अथवा 6 अंकों का पिनकोड चुनें।"
            )}
          </p>
        </div>

        {/* GPS Auto-Detect Button */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card">
          <button
            onClick={detectLocation}
            disabled={isDetecting}
            className="flex items-center justify-between w-full p-3 rounded-2xl bg-brand-50 border border-brand-200 text-brand-900 hover:bg-brand-100 transition"
          >
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-brand-500 text-white flex items-center justify-center shadow-sm">
                <Crosshair className="h-5 w-5" />
              </div>
              <div className="text-left">
                <h4 className="text-xs font-bold">
                  {isDetecting
                    ? t("Detecting current coordinates...", "जीपीएस लोकेशन ढूंढी जा रही है...")
                    : t("Use Current GPS Location", "वर्तमान जीपीएस लोकेशन का उपयोग करें")}
                </h4>
                <p className="text-[10px] text-slate-500">
                  {t("Fastest accurate matching with nearby pros", "नजदीकी कारीगरों से तेज मिलान")}
                </p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-brand-600" />
          </button>
        </div>

        {/* Pincode Search Box */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            {t("Search by Pincode", "पिनकोड द्वारा खोजें")}
          </h3>

          <form onSubmit={checkPincode} className="flex gap-2">
            <Input
              type="text"
              maxLength={6}
              value={inputPincode}
              onChange={(e) => setInputPincode(e.target.value.replace(/\D/g, ""))}
              placeholder="e.g. 110001, 560001, 400050"
              className="text-sm font-semibold tracking-wider"
            />
            <Button type="submit" variant="default" size="md" className="shrink-0 font-bold rounded-xl">
              {t("Check", "जांचें")}
            </Button>
          </form>

          {pinStatus && (
            <div className="flex items-start gap-2 p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-navy-950 font-medium">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{pinStatus}</span>
            </div>
          )}
        </div>

        {/* Popular City Metro Hubs Grid */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            {t("Select From Major Metro Hubs", "प्रमुख शहरों में से चुनें")}
          </h3>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {CITY_HUBS.map((city) => (
              <button
                key={city.id}
                onClick={() => handleCitySelect(city)}
                className={`flex flex-col items-center justify-center p-4 rounded-2xl border text-center transition ${
                  selectedCity.id === city.id
                    ? "border-brand-500 bg-brand-50 text-brand-800 font-bold shadow-sm"
                    : "border-slate-200 bg-slate-50/50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                <MapPin
                  className={`h-5 w-5 mb-1.5 ${
                    selectedCity.id === city.id ? "text-brand-600" : "text-slate-400"
                  }`}
                />
                <span className="text-xs font-bold">{city.name}</span>
                <span className="text-[10px] text-slate-400">{city.nameHi}</span>
              </button>
            ))}
          </div>

          <div className="pt-4 border-t border-slate-100 text-center">
            <Button
              variant="secondary"
              size="lg"
              onClick={() => router.push("/services")}
              className="w-full font-bold rounded-2xl gap-2 shadow-glow"
            >
              <span>{t("Continue to Services", "सेवाओं पर आगे बढ़ें")}</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
