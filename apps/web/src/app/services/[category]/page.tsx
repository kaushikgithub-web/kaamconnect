"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { notFound, useParams } from "next/navigation";
import {
  ChevronRight,
  ShieldCheck,
  Award,
  CheckCircle2,
  Clock,
  Search,
  ArrowRight,
  MapPin,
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
  Info,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useLocation } from "@/context/LocationContext";
import { SERVICE_CATEGORIES, VERIFIED_PROVIDERS } from "@/lib/constants";
import { ALL_SERVICE_ITEMS } from "@/data/services";
import { formatCurrency } from "@/lib/utils";
import { ServiceCard } from "@/components/services/ServiceCard";
import { RelatedServices } from "@/components/services/RelatedServices";
import { RatingStars } from "@/components/ui/RatingStars";
import { Button } from "@/components/ui/Button";

export default function CategoryDetailPage() {
  const params = useParams();
  const catSlug = params?.category as string;
  const { t, language } = useLanguage();
  const { selectedCity } = useLocation();
  const [searchQuery, setSearchQuery] = useState("");

  const category = SERVICE_CATEGORIES.find((c) => c.slug === catSlug);

  const categoryServices = useMemo(() => {
    if (!category) return [];
    return ALL_SERVICE_ITEMS.filter((item) => item.categoryId === category.id);
  }, [category]);

  const filteredServices = useMemo(() => {
    if (!searchQuery.trim()) return categoryServices;
    return categoryServices.filter(
      (item) =>
        item.nameEn.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.nameHi.includes(searchQuery) ||
        item.description.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [categoryServices, searchQuery]);

  if (!category) {
    return (
      <div className="min-h-screen bg-surface-secondary py-20 flex items-center justify-center">
        <div className="rounded-xl border border-border bg-white p-8 max-w-md text-center space-y-4 shadow-subtle">
          <h2 className="text-xl font-bold text-navy-900">
            {t("Category Not Found", "श्रेणी उपलब्ध नहीं है")}
          </h2>
          <p className="text-xs text-text-secondary">
            {t(
              "The requested service category does not exist in our catalog.",
              "अनुरोधित सेवा श्रेणी हमारी सूची में मौजूद नहीं है।"
            )}
          </p>
          <Link href="/services">
            <Button variant="default" size="sm">
              {t("Back to All Services", "सभी सेवाएं देखें")}
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  // Verified providers for this trade
              const tradeProviders = VERIFIED_PROVIDERS.slice(0, 2);

  const getCategoryIcon = (iconName: string) => {
    const iconClass = "h-8 w-8 text-navy-900";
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
                <div className="min-h-screen bg-surface-secondary py-8 sm:py-12">
                  <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-8">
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
                        {language === "hi" ? category.nameHi : category.nameEn}
                    </span>
                  </nav>

                  {/* Category Hero Banner */}
                  <div className="rounded-2xl border border-border bg-white p-6 sm:p-8 shadow-subtle">
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
                      <div className="lg:col-span-8 space-y-4">
                        <div className="flex items-center gap-3">
                          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-surface-secondary border border-border">
                            {getCategoryIcon(category.iconName)}
                          </div>
                          <div>
                            <span className="text-xs font-bold uppercase tracking-wider text-accent block">
                              {t("SERVICE CATEGORY", "सेवा श्रेणी")}
                            </span>
                            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-navy-900 tracking-tight">
                              {language === "hi" ? category.nameHi : category.nameEn}
                            </h1>
                          </div>
                        </div>

                            <p className="text-xs sm:text-sm text-text-secondary leading-relaxed max-w-2xl">
                              {language === "hi" ? category.descriptionHi : category.description}
                            </p>

                            {/* Trust Attributes */}
                            <div className="pt-2 flex flex-wrap items-center gap-4 sm:gap-6 text-xs text-text-secondary">
                              <div className="flex items-center gap-1.5 font-medium text-emerald-800">
                                <ShieldCheck className="h-4 w-4 text-success" />
                                <span>{t("Identity & Trade Verified", "पहचान व कौशल सत्यापित")}</span>
                              </div>
                              <div className="flex items-center gap-1.5 font-medium text-navy-800">
                                <Award className="h-4 w-4 text-blue-600" />
                                <span>{t("7-Day Quality Warranty", "7-दिन री-सर्विस वारंटी")}</span>
                              </div>
                              <div className="flex items-center gap-1.5 font-medium text-navy-800">
                                <CheckCircle2 className="h-4 w-4 text-accent" />
                                <span>{t("OTP Secured Completion", "OTP सुरक्षित कार्य पुष्टि")}</span>
                              </div>
                            </div>
                          </div>

                            {/* Quick Demo Rate Card */}
                            <div className="lg:col-span-4 rounded-xl bg-surface-secondary border border-border p-5 space-y-3">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-text-muted">
                                  {category.pricingType === "DAILY_WAGE"
                                    ? t("Daily Wage (Demo)", "दैनिक दर (डेमो)")
                                    : category.pricingType === "QUOTE"
                                      ? t("Rate (Demo)", "दर (डेमो)")
                                      : t("Starts from (Demo)", "शुरुआती दर (डेमो)")}
                                </span>
                                <span className="text-[10px] font-bold text-accent bg-orange-50 px-1.5 py-0.5 rounded border border-orange-200">
                                  {t("Demo Rate", "डेमो दर")}
                                </span>
                              </div>

                              <div className="text-2xl font-extrabold text-navy-900">
                                {formatCurrency(category.startingPrice)}
                                <span className="text-xs text-text-muted font-normal ml-1">
                                  /{category.unit}
                                </span>
                              </div>

                              <p className="text-[11px] text-text-secondary leading-normal">
                                {t(
                                  "Choose a specific task package below or book direct with a verified craftsman.",
                                  "नीचे दिए गए विशिष्ट सेवा पैकेजों में से चुनें अथवा सीधे कारीगर बुक करें।"
                                )}
                              </p>

                              <div className="pt-1 text-xs text-navy-800 font-semibold flex items-center gap-1">
                                <MapPin className="h-3.5 w-3.5 text-accent" />
                                <span>{selectedCity.name} {t("Hub Active", "हब सक्रिय")}</span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Demo Pricing Notice */}
                        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900 flex items-start gap-2">
                          <Info className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                          <p className="text-[11px] sm:text-xs">
                            {t(
                              "Demonstration Pricing: Rates shown below are indicative demo figures for testing the customer booking flow. Actual rates will be finalized with published rate cards upon live service rollout.",
                              "डेमो दर सूचना: नीचे दी गई दरें टेस्टिंग हेतु सांकेतिक हैं। वास्तविक दरें सेवा शुरू होने पर आधिकारिक रेट कार्ड के अनुसार लागू होंगी।"
                            )}
                          </p>
                        </div>

                        {/* Sub-services Catalog Header & Search */}
                        <div className="space-y-6">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div>
                                <h2 className="text-xl sm:text-2xl font-extrabold text-navy-900 tracking-tight">
                                  {t("Available Services in this Trade", "इस श्रेणी की उपलब्ध सेवाएं")}
                                </h2>
                                <p className="text-xs text-text-secondary">
                                  {t(
                                    `Showing ${filteredServices.length} specific tasks for ${category.nameEn}`,
                                    `${category.nameEn} के अंतर्गत ${filteredServices.length} विशिष्ट सेवाएं उपलब्ध`
                                  )}
                                </p>
                              </div>

                              {/* In-category Search Box */}
                              <div className="relative sm:w-72">
                                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-text-muted" />
                                <input
                                  type="text"
                                  value={searchQuery}
                                  onChange={(e) => setSearchQuery(e.target.value)}
                                  placeholder={t("Filter tasks...", "सेवाएं खोजें...")}
                                  className="w-full rounded-lg border border-border bg-white pl-8 pr-3 py-1.5 text-xs text-navy-900 placeholder:text-text-muted focus:outline-none focus:border-navy-900"
                                />
                              </div>
                            </div>

                                  {/* Service Cards Grid */}
                                  {filteredServices.length > 0 ? (
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                                      {filteredServices.map((service) => (
                                        <ServiceCard
                                          key={service.id}
                                          service={service}
                                          category={category}
                                          showCategoryBadge={false}
                                        />
                                      ))}
                                    </div>
                                  ) : (
                                    <div className="rounded-xl border border-dashed border-border bg-white p-8 text-center space-y-2">
                                      <p className="text-xs text-text-muted">
                                        {t("No tasks found matching your search.", "कोई सेवा नहीं मिली।")}
                                      </p>
                                      <Button
                                        onClick={() => setSearchQuery("")}
                                        variant="outline"
                                        size="sm"
                                        className="text-xs"
                                      >
                            {t("Show All Tasks", "सभी सेवाएं दिखाएं")}
                          </Button>
                        </div>
          )}
                      </div>

                          {/* Verified Craftsmen in this Category */}
                          <div className="rounded-2xl border border-border bg-white p-6 sm:p-8 shadow-subtle space-y-6">
                            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                              <div>
                                <span className="text-xs font-bold uppercase tracking-wider text-accent">
                                  {t("VERIFIED LOCAL SPECIALISTS", "प्रमाणित स्थानीय कारीगर")}
                                </span>
                                <h3 className="text-lg sm:text-xl font-extrabold text-navy-900 tracking-tight">
                                  {t(`Active ${category.nameEn} Specialists in Lucknow`, `लखनऊ में सक्रिय ${category.nameEn} विशेषज्ञ`)}
                                </h3>
                              </div>
                            </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                  {tradeProviders.map((provider) => (
                                    <div
                                      key={provider.id}
                                      className="rounded-xl border border-border p-4 bg-surface-secondary/40 flex items-start justify-between gap-4"
                                    >
                                          <div className="flex items-start gap-3">
                                            <div className="h-11 w-11 shrink-0 rounded-full overflow-hidden bg-slate-100 border border-border">
                                              <img
                                                src={provider.avatar}
                                                alt={provider.name}
                                                className="h-full w-full object-cover"
                                              />
                                            </div>
                                              <div className="space-y-1">
                                                <div className="flex items-center gap-1">
                                                  <h4 className="text-sm font-bold text-navy-900">
                                                    {provider.name}
                                                  </h4>
                                                  <ShieldCheck className="h-3.5 w-3.5 text-success shrink-0" />
                                                </div>
                                                <div className="flex items-center gap-2 text-xs text-text-muted">
                                                  <RatingStars rating={provider.rating} size="sm" showNumber={true} />
                                                  <span>•</span>
                                                  <span>{provider.completedJobs}+ jobs</span>
                                                </div>
                                                <p className="text-[11px] text-text-secondary">
                                                  {provider.experienceYears} {t("Years Experience", "वर्ष का अनुभव")} • {provider.city}
                                                </p>
                                              </div>
                                            </div>

                                            <Link href={`/book?service=${category.slug}&providerId=${provider.id}`}>
                                              <Button
                                                variant="outline"
                                                size="sm"
                                                className="text-xs font-bold border-navy-800 text-navy-900 hover:bg-slate-100 shrink-0 h-8"
                                              >
                                                {t("Book", "बुक करें")}
                                              </Button>
                                            </Link>
                                          </div>
            ))}
                                        </div>
                                      </div>

                                      {/* Related & Complementary Services */}
                                      <RelatedServices
                                        currentServiceId=""
                                        categoryId={category.id}
                                      />
                                    </div>
    </div>
                              );
}
