"use client";

import React from "react";
import Link from "next/link";
import {
  ShieldCheck,
  MapPin,
  Award,
  ArrowRight,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { VERIFIED_PROVIDERS } from "@/lib/constants";
import { RatingStars } from "@/components/ui/RatingStars";
import { Button } from "@/components/ui/Button";

export const VerifiedPartnersSection: React.FC = () => {
  const { t, language } = useLanguage();

  return (
    <section className="py-14 sm:py-20 bg-surface-secondary border-b border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-10 gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <span className="text-xs font-bold uppercase tracking-wider text-accent">
              {t("EXPERIENCED LOCAL CRAFTSMEN", "अनुभवी स्थानीय कारीगर")}
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight">
              {t("Top-Rated Professionals in Lucknow", "लखनऊ के शीर्ष रेटेड कारीगर")}
            </h2>
            <p className="text-sm text-text-secondary">
              {t(
                "Skilled technicians and master mistris with proven track records serving residential colonies across Lucknow.",
                "लखनऊ की विभिन्न कॉलोनियों में विश्वसनीय सेवाएं दे रहे प्रमाणित कारीगर एवं मिस्त्री।"
              )}
            </p>
          </div>

          <Link
            href="/services"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-accent hover:text-orange-700 transition"
          >
            <span>{t("Browse All Professionals", "सभी कारीगर देखें")}</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {VERIFIED_PROVIDERS.map((provider) => (
            <div
              key={provider.id}
              className="flex flex-col justify-between rounded-xl border border-border bg-white p-5 shadow-2xs hover:shadow-subtle transition duration-150"
            >
              <div>
                {/* Header with Avatar & Details */}
                <div className="flex items-center gap-3 mb-4">
                  <div className="relative h-12 w-12 shrink-0 rounded-full overflow-hidden bg-slate-100 border border-border">
                    <img
                      src={provider.avatar}
                      alt={provider.name}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="truncate">
                    <div className="flex items-center gap-1">
                      <h3 className="text-sm font-bold text-navy-900 truncate">
                        {provider.name}
                      </h3>
                      <ShieldCheck className="h-3.5 w-3.5 text-success shrink-0" />
                    </div>
                    <span className="text-xs font-semibold text-accent block truncate">
                      {language === "hi" ? provider.tradeHi : provider.trade}
                    </span>
                  </div>
                </div>

                {/* Rating & Completed Jobs */}
                <div className="flex items-center justify-between rounded-lg bg-surface-secondary px-3 py-1.5 border border-border mb-3 text-xs">
                  <RatingStars rating={provider.rating} size="sm" showNumber={true} />
                  <span className="font-semibold text-navy-900">
                    {provider.completedJobs}+ {t("jobs", "कार्य")}
                  </span>
                </div>

                {/* Experience & Location */}
                <div className="space-y-1.5 mb-4 text-xs text-text-secondary">
                  <div className="flex items-center gap-1.5">
                    <Award className="h-3.5 w-3.5 text-text-muted shrink-0" />
                    <span>
                      {provider.experienceYears} {t("Years Experience", "वर्ष का अनुभव")}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-text-muted shrink-0" />
                    <span className="truncate">{provider.city}</span>
                  </div>
                </div>

                {/* Skills tags */}
                <div className="flex flex-wrap gap-1 mb-4">
                  {provider.skills.slice(0, 3).map((skill, i) => (
                    <span
                      key={i}
                      className="rounded bg-surface-secondary px-2 py-0.5 text-[10px] font-medium text-text-secondary border border-border/60"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </div>

              {/* Action Button */}
              <div className="pt-3 border-t border-border">
                <Link href={`/book?service=general&providerId=${provider.id}`}>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full text-xs font-bold border-navy-800 text-navy-900 hover:bg-slate-100 h-8"
                  >
                    <span>{t("Book Professional", "बुक करें")}</span>
                  </Button>
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
