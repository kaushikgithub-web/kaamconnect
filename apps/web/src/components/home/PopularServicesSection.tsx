"use client";

import React from "react";
import Link from "next/link";
import {
  Clock,
  Check,
  ArrowRight,
  ShieldCheck,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { SERVICE_ITEMS } from "@/lib/constants";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";

export const PopularServicesSection: React.FC = () => {
  const { t, language } = useLanguage();

  // Pick top 6 popular packages across trades
  const featuredServices = SERVICE_ITEMS.filter((item) => item.popular).slice(0, 6);

  return (
    <section className="py-14 sm:py-20 bg-white border-b border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-10 gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <span className="text-xs font-bold uppercase tracking-wider text-accent">
              {t("TRANSPARENT STANDARD PACKAGES", "मानक कार्य पैकेज")}
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight">
              {t("Popular Home Services", "सर्वाधिक बुक होने वाली सेवाएं")}
            </h2>
            <p className="text-sm text-text-secondary">
              {t(
                "Standard upfront rates with no hidden charges. Inspected, serviced, and covered by a 7-day warranty.",
                "बिना किसी छुपे शुल्क के स्पष्ट दरें। 7-दिन की री-सर्विस वारंटी के साथ सुरक्षित कार्य।"
              )}
            </p>
          </div>

          <Link
            href="/services"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-accent hover:text-orange-700 transition"
          >
            <span>{t("Browse All Services", "सभी सेवाएं देखें")}</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {/* Services Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {featuredServices.map((service) => (
            <div
              key={service.id}
              className="flex flex-col justify-between rounded-xl border border-border bg-white p-5 shadow-2xs hover:shadow-subtle hover:border-slate-300 transition duration-150"
            >
              <div>
                {/* Header */}
                <div className="flex items-start justify-between gap-2 mb-2">
                  <h3 className="text-base font-bold text-navy-900">
                    {language === "hi" ? service.nameHi : service.nameEn}
                  </h3>
                  <span className="text-xs font-bold text-navy-900 bg-surface-secondary px-2.5 py-1 rounded-md shrink-0">
                    {formatCurrency(service.price)}
                  </span>
                </div>

                {/* Duration & Unit */}
                <div className="flex items-center gap-3 text-xs text-text-muted mb-3">
                  <div className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-text-secondary" />
                    <span>{service.estimatedDuration}</span>
                  </div>
                  <span>•</span>
                  <span>{service.unit}</span>
                </div>

                <p className="text-xs text-text-secondary leading-relaxed mb-4">
                  {service.description}
                </p>

                {/* Key Inclusions */}
                {service.included && service.included.length > 0 && (
                  <div className="space-y-1.5 mb-4">
                    {service.included.slice(0, 3).map((inc, i) => (
                      <div key={i} className="flex items-start gap-1.5 text-xs text-text-secondary">
                        <Check className="h-3.5 w-3.5 text-success shrink-0 mt-0.5" />
                        <span className="line-clamp-1">{inc}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Action Button */}
              <div className="pt-3 border-t border-border/80 flex items-center justify-between">
                <span className="text-[11px] text-text-muted">
                  {t("7-Day Warranty", "7 दिन वारंटी")}
                </span>
                <Link href={`/book?service=${service.slug}`}>
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-navy-800 text-navy-900 hover:bg-slate-100 font-semibold text-xs px-3.5 h-8"
                  >
                    <span>{t("Book Now", "बुक करें")}</span>
                    <ArrowRight className="h-3.5 w-3.5 ml-1" />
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
