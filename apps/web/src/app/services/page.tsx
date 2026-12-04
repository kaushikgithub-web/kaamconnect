"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import {
  Search,
  ArrowUpDown,
  RotateCcw,
  Info,
  ChevronRight,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { SERVICE_CATEGORIES } from "@/lib/constants";
import { ALL_SERVICE_ITEMS } from "@/data/services";
import { PricingType } from "@/types";
import { ServiceCard } from "@/components/services/ServiceCard";
import { Button } from "@/components/ui/Button";

type SortOption = "POPULARITY" | "PRICE_ASC" | "PRICE_DESC" | "DURATION";

export default function ServicesPage() {
  const { t, language } = useLanguage();
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedPricing, setSelectedPricing] = useState<PricingType | "ALL">("ALL");
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [sortBy, setSortBy] = useState<SortOption>("POPULARITY");

  // Filtering & Sorting Logic
  const filteredAndSortedItems = useMemo(() => {
    let result = ALL_SERVICE_ITEMS.filter((item) => {
      // Search matching (English & Hindi)
      const matchesSearch =
        searchTerm === "" ||
        item.nameEn.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.nameHi.includes(searchTerm) ||
        item.description.toLowerCase().includes(searchTerm.toLowerCase());

      // Pricing model matching
      const matchesPricing =
        selectedPricing === "ALL" || item.pricingType === selectedPricing;

      // Category matching
      const category = SERVICE_CATEGORIES.find((c) => c.id === item.categoryId);
      const matchesCategory =
        selectedCategory === "ALL" || (category && category.slug === selectedCategory);

      return matchesSearch && matchesPricing && matchesCategory;
    });

    // Sorting
    result.sort((a, b) => {
      if (sortBy === "PRICE_ASC") {
        return a.price - b.price;
      }
      if (sortBy === "PRICE_DESC") {
        return b.price - a.price;
      }
      if (sortBy === "DURATION") {
        return a.estimatedDuration.localeCompare(b.estimatedDuration);
      }
      // Default: Popularity first, then title
      if (a.popular && !b.popular) return -1;
      if (!a.popular && b.popular) return 1;
      return a.nameEn.localeCompare(b.nameEn);
    });

    return result;
  }, [searchTerm, selectedPricing, selectedCategory, sortBy]);

  const resetFilters = () => {
    setSearchTerm("");
    setSelectedPricing("ALL");
    setSelectedCategory("ALL");
    setSortBy("POPULARITY");
  };

  return (
    <div className="min-h-screen bg-surface-secondary py-8 sm:py-12">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-6 sm:space-y-8">
        {/* Breadcrumb Navigation */}
        <nav className="flex items-center gap-1.5 text-xs text-text-muted">
          <Link href="/" className="hover:text-navy-900 transition">
            Home
          </Link>
          <ChevronRight className="h-3 w-3" />
          <span className="font-semibold text-navy-900">
            {t("All Services", "सभी सेवाएं")}
          </span>
        </nav>

        {/* Page Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <span className="text-xs font-bold uppercase tracking-wider text-accent">
              {t("HYPERLOCAL SERVICES CATALOG — LUCKNOW", "हाइपरलोकल सेवा सूची — लखनऊ")}
            </span>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-navy-900 tracking-tight">
              {t("All Services & Skilled Trades", "सभी घरेलू सेवाएं एवं कुशल कारीगर")}
            </h1>
            <p className="text-xs sm:text-sm text-text-secondary leading-relaxed">
              {t(
                "Find verified plumbers, electricians, masons, carpenters, and helpers across Lucknow with standardized rate cards and 7-day re-service warranty.",
                "लखनऊ में सत्यापित प्लंबर, इलेक्ट्रीशियन, राजमिस्त्री, कारपेंटर और दैनिक मजदूर खोजें — पारदर्शी दरों एवं 7-दिन की री-सर्विस वारंटी के साथ।"
              )}
            </p>
          </div>

          <Link href="/categories" className="shrink-0">
            <Button
              variant="outline"
              size="sm"
              className="text-xs font-bold border-navy-800 text-navy-900 hover:bg-slate-100"
            >
              <span>{t("Browse by Category", "श्रेणी अनुसार देखें")}</span>
              <ChevronRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          </Link>
        </div>

        {/* Demonstration Pricing Notice Banner */}
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 sm:p-4 text-xs text-amber-900 flex items-start gap-2.5">
          <Info className="h-4 w-4 text-accent shrink-0 mt-0.5" />
          <div className="space-y-0.5 leading-relaxed">
            <span className="font-bold block">
              {t("Demonstration Pricing Preview", "डेमो दर सूचना")}
            </span>
            <p className="text-amber-800 text-[11px] sm:text-xs">
              {t(
                "All published rates and quotes in this catalog are demonstration figures for customer workflow testing prior to official launch. Final billing is verified via on-site job inspection.",
                "इस सूची में प्रदर्शित सभी दरें केवल ग्राहक अनुभव टेस्टिंग हेतु सांकेतिक (डेमो) दरें हैं। वास्तविक बिलिंग कार्य स्थल पर पुष्टि के उपरांत ही मान्य होगी।"
              )}
            </p>
          </div>
        </div>

        {/* Search, Filter & Sort Toolbar */}
        <div className="rounded-xl border border-border bg-white p-4 sm:p-5 shadow-2xs space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            {/* Search Input */}
            <div className="md:col-span-6 relative">
              <Search className="absolute left-3.5 top-3 h-4 w-4 text-text-muted" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={t(
                  "Search by service name (e.g. tap, fan, switch, mistri, tile, painting)...",
                  "सेवा का नाम खोजें (जैसे नल, पंखा, स्विच, मिस्त्री, टाइल)..."
                )}
                className="w-full rounded-lg border border-border bg-surface-secondary/70 pl-9 pr-4 py-2 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none focus:border-navy-900 focus:bg-white transition"
              />
            </div>

            {/* Pricing Model Filter */}
            <div className="md:col-span-3 flex items-center gap-1 overflow-x-auto pb-1 md:pb-0">
              {[
                { id: "ALL", labelEn: "All Types", labelHi: "सभी" },
                { id: "FIXED", labelEn: "Fixed", labelHi: "फिक्स" },
                { id: "DAILY_WAGE", labelEn: "Daily Wage", labelHi: "दैनिक" },
                { id: "QUOTE", labelEn: "Inspection", labelHi: "कोटेशन" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setSelectedPricing(tab.id as any)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold shrink-0 transition ${
                    selectedPricing === tab.id
                      ? "bg-navy-900 text-white"
                      : "bg-surface-secondary text-text-secondary hover:bg-slate-200/70"
                  }`}
                >
                  {language === "hi" ? tab.labelHi : tab.labelEn}
                </button>
              ))}
            </div>

            {/* Sorting Dropdown */}
            <div className="md:col-span-3 flex items-center gap-2 justify-end">
              <span className="text-[11px] text-text-muted shrink-0 flex items-center gap-1 font-medium">
                <ArrowUpDown className="h-3 w-3" />
                {t("Sort:", "क्रम:")}
              </span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy-900 focus:outline-none cursor-pointer"
              >
                <option value="POPULARITY">{t("Popularity", "सर्वाधिक मांग")}</option>
                <option value="PRICE_ASC">{t("Price: Low to High", "दर: कम से ज्यादा")}</option>
                <option value="PRICE_DESC">{t("Price: High to Low", "दर: ज्यादा से कम")}</option>
                <option value="DURATION">{t("Duration", "अनुमानित समय")}</option>
              </select>
            </div>
          </div>

          {/* Category Filter Pills (All 12) */}
          <div className="pt-3 border-t border-border flex items-center gap-1.5 overflow-x-auto scrollbar-none">
            <button
              onClick={() => setSelectedCategory("ALL")}
              className={`rounded-full px-3 py-1 text-xs font-semibold shrink-0 transition ${
                selectedCategory === "ALL"
                  ? "bg-navy-900 text-white"
                  : "bg-surface-secondary text-text-secondary hover:bg-slate-200/70"
              }`}
            >
              {t("All Trades", "सभी ट्रेड्स")} ({ALL_SERVICE_ITEMS.length})
            </button>
            {SERVICE_CATEGORIES.map((cat) => {
              const count = ALL_SERVICE_ITEMS.filter((i) => i.categoryId === cat.id).length;
              return (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.slug)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold shrink-0 transition ${
                    selectedCategory === cat.slug
                      ? "bg-navy-900 text-white"
                      : "bg-surface-secondary text-text-secondary hover:bg-slate-200/70"
                  }`}
                >
                  <span>{language === "hi" ? cat.nameHi : cat.nameEn}</span>
                  <span className="ml-1 opacity-70">({count})</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Results Counter & Reset */}
        <div className="flex items-center justify-between text-xs text-text-muted">
          <span>
            {t(
              `Showing ${filteredAndSortedItems.length} of ${ALL_SERVICE_ITEMS.length} verified services`,
              `${ALL_SERVICE_ITEMS.length} में से ${filteredAndSortedItems.length} सेवाएं प्रदर्शित`
            )}
          </span>

          {(searchTerm || selectedPricing !== "ALL" || selectedCategory !== "ALL" || sortBy !== "POPULARITY") && (
            <button
              onClick={resetFilters}
              className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{t("Reset Filters", "फ़िल्टर रीसेट करें")}</span>
            </button>
          )}
        </div>

        {/* Services Grid */}
        {filteredAndSortedItems.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredAndSortedItems.map((service) => {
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
        ) : (
          /* Empty Search State */
          <div className="rounded-2xl border border-dashed border-border bg-white p-12 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
              <Search className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-navy-900">
                {t("No services match your filters", "कोई सेवा नहीं मिली")}
              </h3>
              <p className="text-xs text-text-muted max-w-sm mx-auto">
                {t(
                  "Try changing your search keyword, selecting 'All Types', or clearing the trade category filter.",
                  "कृपया कीवर्ड बदलकर खोजें अथवा फ़िल्टर रीसेट करें।"
                )}
              </p>
            </div>
            <Button
              onClick={resetFilters}
              variant="outline"
              size="sm"
              className="font-bold text-xs"
            >
              {t("Clear All Filters", "सभी फ़िल्टर हटाएं")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
