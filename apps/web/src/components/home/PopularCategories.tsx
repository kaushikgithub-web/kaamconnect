"use client";

import React from "react";
import Link from "next/link";
import {
  Wrench,
  Zap,
  Hammer,
  Users,
  PenTool,
  Paintbrush,
  Grid,
  Cpu,
  Sparkles,
  Layers,
  Flame,
  Square,
  ArrowRight,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { SERVICE_CATEGORIES } from "@/lib/constants";
import { formatCurrency } from "@/lib/utils";

export const PopularCategories: React.FC = () => {
  const { t, language } = useLanguage();

  const getCategoryIcon = (iconName: string) => {
    const iconClass = "h-5 w-5 text-navy-800";
    switch (iconName) {
      case "Wrench":
        return <Wrench className={iconClass} />;
      case "Zap":
        return <Zap className={iconClass} />;
      case "Hammer":
        return <Hammer className={iconClass} />;
      case "Users":
        return <Users className={iconClass} />;
      case "PenTool":
        return <PenTool className={iconClass} />;
      case "Paintbrush":
        return <Paintbrush className={iconClass} />;
      case "Grid":
        return <Grid className={iconClass} />;
      case "Cpu":
        return <Cpu className={iconClass} />;
      case "Sparkles":
        return <Sparkles className={iconClass} />;
      case "Layers":
        return <Layers className={iconClass} />;
      case "Flame":
        return <Flame className={iconClass} />;
      case "Square":
        return <Square className={iconClass} />;
      default:
        return <Wrench className={iconClass} />;
    }
  };

  return (
    <section className="py-14 sm:py-20 bg-surface-secondary border-b border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-10 gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <span className="text-xs font-bold uppercase tracking-wider text-accent">
              {t("VERIFIED TRADE CATALOG", "सत्यापित कार्य सूची")}
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight">
              {t("Popular Service Categories", "प्रमुख सेवाएं और कारीगर")}
            </h2>
            <p className="text-sm text-text-secondary">
              {t(
                "From quick home repairs and deep cleaning to full masonry construction and daily wage helpers.",
                "नल, बिजली, पंखा रिपेयर से लेकर मकान निर्माण, टाइल फिटिंग एवं दैनिक मजदूरी तक।"
              )}
            </p>
          </div>

          <Link
            href="/services"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-accent hover:text-orange-700 transition"
          >
            <span>{t("View All Categories", "सभी 12 श्रेणियां देखें")}</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {/* 12 Categories Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
          {SERVICE_CATEGORIES.map((category) => (
            <Link
              key={category.id}
              href={`/services/${category.slug}`}
              className="group flex flex-col justify-between rounded-xl border border-border bg-white p-5 shadow-2xs hover:shadow-subtle hover:border-slate-300 transition duration-150"
            >
              <div>
                <div className="flex items-start justify-between mb-3.5">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-surface-secondary border border-border">
                    {getCategoryIcon(category.iconName)}
                  </div>
                  {category.isPopular && (
                    <span className="text-[11px] font-semibold text-accent bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
                      {t("Popular", "लोकप्रिय")}
                    </span>
                  )}
                </div>

                <h3 className="text-base font-bold text-navy-900 group-hover:text-accent transition-colors">
                  {language === "hi" ? category.nameHi : category.nameEn}
                </h3>
                <p className="mt-1 text-xs text-text-secondary line-clamp-2 leading-relaxed">
                  {language === "hi" ? category.descriptionHi : category.description}
                </p>
              </div>

              {/* Bottom Price & Link */}
              <div className="mt-4 pt-3 border-t border-border/80 flex items-center justify-between text-xs">
                <div>
                  <span className="text-[10px] text-text-muted block">
                    {category.pricingType === "DAILY_WAGE"
                      ? t("Daily Wage", "दैनिक दर")
                      : category.pricingType === "QUOTE"
                      ? t("Inspection / Rate", "रेट")
                      : t("Starting from", "शुरुआती दर")}
                  </span>
                  <div className="font-extrabold text-navy-900 text-sm">
                    {formatCurrency(category.startingPrice)}
                    <span className="text-[10px] text-text-muted font-normal ml-0.5">
                      /{category.unit}
                    </span>
                  </div>
                </div>

                <span className="font-semibold text-navy-800 text-xs flex items-center gap-1 group-hover:text-accent transition-colors">
                  <span>{t("View", "देखें")}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
};
