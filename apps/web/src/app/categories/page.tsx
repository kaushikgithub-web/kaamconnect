"use client";

import React from "react";
import Link from "next/link";
import { ChevronRight, ArrowRight, ShieldCheck, MapPin } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useLocation } from "@/context/LocationContext";
import { SERVICE_CATEGORIES } from "@/lib/constants";
import { CategoryCard } from "@/components/services/CategoryCard";
import { Button } from "@/components/ui/Button";

export default function CategoriesPage() {
  const { t } = useLanguage();
  const { selectedCity } = useLocation();

  return (
    <div className="min-h-screen bg-surface-secondary py-8 sm:py-12">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-6 sm:space-y-8">
        {/* Breadcrumb Navigation */}
        <nav className="flex items-center gap-1.5 text-xs text-text-muted">
          <Link href="/" className="hover:text-navy-900 transition">
            Home
          </Link>
          <ChevronRight className="h-3 w-3" />
          <Link href="/services" className="hover:text-navy-900 transition">
            {t("Services", "सेवाएं")}
          </Link>
          <ChevronRight className="h-3 w-3" />
          <span className="font-semibold text-navy-900">
            {t("All Categories", "सभी श्रेणियां")}
          </span>
        </nav>

        {/* Page Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <span className="text-xs font-bold uppercase tracking-wider text-accent">
              {t("TRADE DIRECTORY", "कारीगर व कार्य श्रेणियां")}
            </span>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-navy-900 tracking-tight">
              {t("Explore Service Categories", "सभी 12 कार्य श्रेणियां")}
            </h1>
            <p className="text-xs sm:text-sm text-text-secondary leading-relaxed">
              {t(
                "Find certified specialists for residential repairs, masonry construction, surface finishing, and daily wage labor across Lucknow.",
                "लखनऊ में मकान मरम्मत, निर्माण, रंग-रोगन एवं दैनिक मजदूरी हेतु प्रमाणित कारीगर चुनें।"
              )}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Link href="/services">
              <Button
                variant="outline"
                size="sm"
                className="text-xs font-bold border-navy-800 text-navy-900 hover:bg-slate-100"
              >
                <span>{t("Browse All Services", "सभी सेवाएं देखें")}</span>
                <ArrowRight className="h-3.5 w-3.5 ml-1" />
              </Button>
            </Link>
          </div>
        </div>

        {/* 12 Categories Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {SERVICE_CATEGORIES.map((category) => (
            <CategoryCard key={category.id} category={category} />
          ))}
        </div>

        {/* Bottom Trust & Helpline Strip */}
        <div className="rounded-xl border border-border bg-white p-6 shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-secondary text-navy-800">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-navy-900">
                {t("Need help choosing the right trade professional?", "सही कारीगर चुनने में सहायता चाहिए?")}
              </h4>
              <p className="text-xs text-text-muted">
                {t(
                  "Our Lucknow dispatch team can help match the right mistri or technician for your job.",
                  "हमारी लखनऊ टीम आपके कार्य के अनुसार उपयुक्त कारीगर तय करने में मदद करेगी।"
                )}
              </p>
            </div>
          </div>

          <a
            href="tel:18001235226"
            className="shrink-0 text-xs font-bold text-navy-900 bg-surface-secondary border border-border px-4 py-2 rounded-lg hover:bg-slate-100 transition"
          >
            {t("Call Helpline: 1800-123-5226", "हेल्पलाइन: 1800-123-5226")}
          </a>
        </div>
      </div>
    </div>
  );
}
