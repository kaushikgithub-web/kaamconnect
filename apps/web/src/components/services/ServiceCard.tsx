"use client";

import React from "react";
import Link from "next/link";
import {
  Clock,
  Check,
  ArrowRight,
  ShieldCheck,
  FileText,
  Calendar,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { ServiceItem, ServiceCategory } from "@/types";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";

interface ServiceCardProps {
  service: ServiceItem;
  category?: ServiceCategory;
  showCategoryBadge?: boolean;
}

export const ServiceCard: React.FC<ServiceCardProps> = ({
  service,
  category,
  showCategoryBadge = true,
}) => {
  const { t, language } = useLanguage();

  const isFixed = service.pricingType === "FIXED";
  const isDailyWage = service.pricingType === "DAILY_WAGE";
  const isQuote = service.pricingType === "QUOTE";

  const categorySlug = category ? category.slug : service.categoryId.replace("cat-", "");

  return (
    <div className="flex flex-col justify-between rounded-xl border border-border bg-white p-5 shadow-2xs hover:shadow-subtle hover:border-slate-300 transition duration-150">
      <div>
        {/* Top Badges */}
        <div className="flex items-start justify-between gap-2 mb-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {showCategoryBadge && category && (
              <span className="text-[11px] font-semibold text-navy-800 bg-surface-secondary px-2 py-0.5 rounded border border-border">
                {language === "hi" ? category.nameHi : category.nameEn}
              </span>
            )}
            {service.popular && (
              <span className="text-[11px] font-semibold text-accent bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
                {t("Popular", "लोकप्रिय")}
              </span>
            )}
          </div>

          <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted bg-surface-secondary px-1.5 py-0.5 rounded">
            {t("Demo Rate", "डेमो दर")}
          </span>
        </div>

        {/* Title */}
        <Link
          href={`/services/${categorySlug}/${service.slug}`}
          className="group block"
        >
          <h3 className="text-base font-bold text-navy-900 group-hover:text-accent transition-colors leading-snug">
            {language === "hi" ? service.nameHi : service.nameEn}
          </h3>
        </Link>

        {/* Price & Duration Strip */}
        <div className="mt-2.5 mb-3 p-2.5 rounded-lg bg-surface-secondary border border-border/70 flex items-center justify-between">
          <div>
            <span className="text-[10px] text-text-muted block">
              {isFixed
                ? t("Standard Package Rate", "मानक दर")
                : isDailyWage
                ? t("Daily Wage Rate", "दैनिक मजदूरी दर")
                : t("Estimated Pricing", "अनुमानित दर")}
            </span>
            <div className="text-sm font-extrabold text-navy-900">
              {isQuote ? (
                <span className="text-xs text-navy-800 font-bold">
                  {t("Price after inspection", "निरीक्षण उपरांत तय")}
                </span>
              ) : (
                <>
                  {formatCurrency(service.price)}
                  <span className="text-[11px] text-text-muted font-normal ml-0.5">
                    /{service.unit}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="text-right text-xs text-text-muted">
            <span className="text-[10px] block">{t("Duration", "अनुमानित समय")}</span>
            <div className="flex items-center gap-1 font-medium text-navy-800">
              <Clock className="h-3 w-3 text-text-muted" />
              <span>{service.estimatedDuration}</span>
            </div>
          </div>
        </div>

        {/* Description */}
        <p className="text-xs text-text-secondary line-clamp-2 leading-relaxed mb-3.5">
          {service.description}
        </p>

        {/* Inclusions */}
        {service.included && service.included.length > 0 && (
          <div className="space-y-1 mb-4">
            {service.included.slice(0, 2).map((item, idx) => (
              <div key={idx} className="flex items-start gap-1.5 text-xs text-text-secondary">
                <Check className="h-3.5 w-3.5 text-success shrink-0 mt-0.5" />
                <span className="line-clamp-1">{item}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Action Footer */}
      <div className="pt-3 border-t border-border flex items-center justify-between gap-2">
        <Link
          href={`/services/${categorySlug}/${service.slug}`}
          className="text-xs font-semibold text-navy-800 hover:text-accent transition flex items-center gap-0.5"
        >
          <span>{t("Details", "विवरण")}</span>
          <ArrowRight className="h-3 w-3" />
        </Link>

        <Link href={`/book?service=${service.slug}`}>
          <Button
            variant="accent"
            size="sm"
            className="text-xs font-bold px-3.5 h-8 gap-1"
          >
            <span>{t("Book Service", "बुक करें")}</span>
            <ArrowRight className="h-3 w-3" />
          </Button>
        </Link>
      </div>
    </div>
  );
};
