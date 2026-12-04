"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { ServiceItem } from "@/types";
import { ALL_SERVICE_ITEMS } from "@/data/services";
import { SERVICE_CATEGORIES } from "@/lib/constants";
import { ServiceCard } from "@/components/services/ServiceCard";

interface RelatedServicesProps {
  currentServiceId: string;
  categoryId: string;
}

export const RelatedServices: React.FC<RelatedServicesProps> = ({
  currentServiceId,
  categoryId,
}) => {
  const { t } = useLanguage();

  // Pick up to 3 services from same category (excluding current), or fallback to other popular services
  let related = ALL_SERVICE_ITEMS.filter(
    (item) => item.categoryId === categoryId && item.id !== currentServiceId
  ).slice(0, 3);

  if (related.length < 3) {
    const additional = ALL_SERVICE_ITEMS.filter(
      (item) => item.id !== currentServiceId && !related.some((r) => r.id === item.id)
    ).slice(0, 3 - related.length);
    related = [...related, ...additional];
  }

  if (related.length === 0) return null;

  return (
    <div className="space-y-6 pt-8 border-t border-border">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-accent">
            {t("RECOMMENDED FOR YOU", "आपके लिए सुझाव")}
          </span>
          <h2 className="text-xl sm:text-2xl font-extrabold text-navy-900 tracking-tight">
            {t("Related & Complementary Services", "संबंधित एवं उपयोगी सेवाएं")}
          </h2>
        </div>
        <Link
          href="/services"
          className="text-xs font-bold text-accent hover:underline flex items-center gap-1 shrink-0"
        >
          <span>{t("Browse Full Catalog", "पूरी सूची देखें")}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {related.map((service) => {
          const category = SERVICE_CATEGORIES.find((c) => c.id === service.categoryId);
          return (
            <ServiceCard
              key={service.id}
              service={service}
              category={category}
              showCategoryBadge={true}
            />
          );
        })}
      </div>
    </div>
  );
};
