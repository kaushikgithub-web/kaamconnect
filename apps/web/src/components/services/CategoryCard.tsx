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
import { ServiceCategory } from "@/types";
import { formatCurrency } from "@/lib/utils";

interface CategoryCardProps {
  category: ServiceCategory;
}

export const CategoryCard: React.FC<CategoryCardProps> = ({ category }) => {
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
    <Link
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

      <div className="mt-4 pt-3 border-t border-border flex items-center justify-between text-xs">
        <div>
          <span className="text-[10px] text-text-muted block">
            {category.pricingType === "DAILY_WAGE"
              ? t("Daily Wage (Demo)", "दैनिक दर (डेमो)")
              : category.pricingType === "QUOTE"
              ? t("Rate (Demo)", "दर (डेमो)")
              : t("Starts from (Demo)", "शुरुआती दर (डेमो)")}
          </span>
          <div className="font-extrabold text-navy-900 text-sm">
            {formatCurrency(category.startingPrice)}
            <span className="text-[10px] text-text-muted font-normal ml-0.5">
              /{category.unit}
            </span>
          </div>
        </div>

        <span className="font-semibold text-navy-800 text-xs flex items-center gap-1 group-hover:text-accent transition-colors">
          <span>{t("Explore", "खोजें")}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </Link>
  );
};
