"use client";

import React, { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Search,
  MapPin,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useLocation } from "@/context/LocationContext";
import { CITY_HUBS, LUCKNOW_LOCALITIES } from "@/lib/constants";
import { Button } from "@/components/ui/Button";

export const HeroSection: React.FC = () => {
  const { t, language } = useLanguage();
  const { selectedCity, setSelectedCity, pincode, setPincode } =
    useLocation();
  const [searchQuery, setSearchQuery] = useState("");
  const router = useRouter();

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      router.push(`/services?q=${encodeURIComponent(searchQuery.trim())}`);
    } else {
      router.push("/services");
    }
  };

  const popularQuickServices = [
    { labelEn: "Plumber", labelHi: "प्लंबर", slug: "plumbing" },
    { labelEn: "Electrician", labelHi: "इलेक्ट्रीशियन", slug: "electrician" },
    { labelEn: "Mistri", labelHi: "मिस्त्री", slug: "mason-mistri" },
    { labelEn: "Carpenter", labelHi: "कारपेंटर", slug: "carpenter" },
    { labelEn: "Painter", labelHi: "पेंटर", slug: "painter" },
    { labelEn: "AC Repair", labelHi: "एसी रिपेयर", slug: "ac-technician" },
  ];

  return (
    <section className="bg-white border-b border-border py-12 lg:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-14 items-center">
          {/* Left Column: Heading, Subheading & Main Search */}
          <div className="lg:col-span-7 space-y-6">
            {/* Small Labels */}
            <div className="space-y-1">
              <span className="inline-block text-xs font-bold uppercase tracking-wider text-accent">
                {t("YOUR TRUSTED LOCAL HOME SERVICES PARTNER", "आपका भरोसेमंद स्थानीय घरेलू सेवा साथी")}
              </span>
              <p className="text-xs sm:text-sm font-semibold text-text-secondary">
                {t(
                  "Every Home Job, Handled by the Right Professional.",
                  "घर का हर काम, सही कारीगर के हाथ।"
                )}
              </p>
            </div>

            {/* Main Heading */}
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-navy-900 tracking-tight leading-[1.18]">
              {t("Ghar Ka Har Kaam,", "घर का हर काम,")}{" "}
              <span className="text-accent">
                {t("Ab Ekdum Aasaan!", "अब एकदम आसान!")}
              </span>
            </h1>

            {/* Supporting Text */}
            <p className="text-base sm:text-lg text-text-secondary max-w-2xl leading-relaxed">
              {t(
                "Find trusted plumbers, electricians, masons, carpenters and other skilled professionals for your home and construction needs in Lucknow.",
                "लखनऊ में अपने घर की मरम्मत और निर्माण कार्यों के लिए पाएं अनुभवी प्लंबर, इलेक्ट्रीशियन, राजमिस्त्री, कारपेंटर और दैनिक मजदूर — उचित व पारदर्शी दरों पर।"
              )}
            </p>

            {/* Main Search Interface */}
            <div className="rounded-2xl border border-border bg-surface-secondary p-3 sm:p-4 shadow-subtle max-w-2xl">
              <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2.5">
                {/* Location / PIN code selector */}
                <div className="relative flex items-center rounded-xl border border-border bg-white px-3.5 py-2.5 sm:w-48 text-xs shrink-0">
                  <MapPin className="h-4 w-4 text-accent shrink-0 mr-2" />
                  <div className="flex-1 truncate">
                    <span className="font-semibold text-navy-900 block truncate">
                      {selectedCity.name}
                    </span>
                    <span className="text-[11px] text-text-muted">
                      PIN: {pincode}
                    </span>
                  </div>
                </div>

                {/* Service Search Input */}
                <div className="relative flex flex-1 items-center rounded-xl border border-border bg-white px-3.5 py-2.5 text-xs sm:text-sm">
                  <Search className="h-4 w-4 text-text-muted shrink-0 mr-2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t(
                      "What service do you need? (e.g. Plumber, Mistri, Switchboard)",
                      "क्या काम कराना है? (जैसे प्लंबर, मिस्त्री, पंखा फिटिंग)"
                    )}
                    className="w-full bg-transparent text-navy-900 placeholder:text-text-muted focus:outline-none"
                  />
                </div>

                {/* Search Services Button */}
                <Button
                  type="submit"
                  variant="accent"
                  size="md"
                  className="rounded-xl shrink-0 font-bold px-5 text-sm h-11"
                >
                  <span>{t("Search Services", "सेवा खोजें")}</span>
                  <ArrowRight className="h-4 w-4 ml-1.5" />
                </Button>
              </form>

              {/* Below the Search: Popular Services */}
              <div className="mt-3.5 pt-3 border-t border-border/80 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-text-muted font-medium text-xs">
                  {t("Popular:", "लोकप्रिय:")}
                </span>
                {popularQuickServices.map((service) => (
                  <Link
                    key={service.slug}
                    href={`/services/${service.slug}`}
                    className="rounded-lg bg-white border border-border px-2.5 py-1 text-xs font-semibold text-navy-900 hover:border-accent hover:text-accent transition shadow-2xs"
                  >
                    {language === "hi" ? service.labelHi : service.labelEn}
                  </Link>
                ))}
              </div>
            </div>

            {/* Policy & Trust Attributes */}
            <div className="pt-2 flex flex-wrap items-center gap-6 text-xs text-text-secondary">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-success" />
                <span>{t("Standard published rate card", "मानक प्रकाशित दर सूची")}</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-success" />
                <span>{t("Identity & trade verified partners", "पहचान व कौशल सत्यापित साथी")}</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-success" />
                <span>{t("7-day re-service warranty", "7-दिन की री-सर्विस वारंटी")}</span>
              </div>
            </div>
          </div>

          {/* Right Column: Clean, Real Indian Technician / Craftsman Photo */}
          <div className="lg:col-span-5">
            <div className="relative rounded-2xl border border-border bg-surface-secondary overflow-hidden shadow-subtle">
              <div className="relative aspect-[4/3] sm:aspect-[5/4] w-full">
                <img
                  src="https://images.unsplash.com/photo-1621905251189-08b45d6a269e?auto=format&fit=crop&w=1000&q=80"
                  alt="Professional electrical and home repair technician working safely at a residential property"
                  className="h-full w-full object-cover object-center"
                />
              </div>

              {/* Informative Captioned Bar */}
              <div className="p-4 bg-white border-t border-border flex items-center justify-between text-xs">
                <div className="space-y-0.5">
                  <div className="font-bold text-navy-900">
                    {t("Verified Trade Specialists in Lucknow", "लखनऊ में प्रमाणित कुशल कारीगर")}
                  </div>
                  <div className="text-text-muted">
                    {t("Serving Gomti Nagar, Hazratganj, Indira Nagar & nearby", "गोमती नगर, हजरतगंज, इंदिरा नगर एवं नजदीकी क्षेत्र")}
                  </div>
                </div>
                <div className="inline-flex items-center gap-1 font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>{t("Inspected", "सत्यापित")}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
