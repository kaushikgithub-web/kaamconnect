"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ChevronRight,
  ShieldCheck,
  Award,
  CheckCircle2,
  XCircle,
  Clock,
  ArrowRight,
  Info,
  Calendar,
  KeyRound,
  FileText,
  PhoneCall,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useLocation } from "@/context/LocationContext";
import { SERVICE_CATEGORIES } from "@/lib/constants";
import { ALL_SERVICE_ITEMS } from "@/data/services";
import { formatCurrency } from "@/lib/utils";
import { RelatedServices } from "@/components/services/RelatedServices";
import { Button } from "@/components/ui/Button";

export default function ServiceDetailPage() {
  const params = useParams();
  const catSlug = params?.category as string;
  const srvSlug = params?.service as string;
  const { t, language } = useLanguage();
  const { selectedCity } = useLocation();

  const category = SERVICE_CATEGORIES.find((c) => c.slug === catSlug);
  const service = ALL_SERVICE_ITEMS.find((s) => s.slug === srvSlug);

  if (!service || !category) {
    return (
        <div className="min-h-screen bg-surface-secondary py-20 flex items-center justify-center">
          <div className="rounded-xl border border-border bg-white p-8 max-w-md text-center space-y-4 shadow-subtle">
            <h2 className="text-xl font-bold text-navy-900">
              {t("Service Not Found", "सेवा उपलब्ध नहीं है")}
            </h2>
            <p className="text-xs text-text-secondary">
              {t(
                "The requested service does not exist in our catalog.",
                "अनुरोधित सेवा हमारी सूची में मौजूद नहीं है।"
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

        const isFixed = service.pricingType === "FIXED";
        const isDailyWage = service.pricingType === "DAILY_WAGE";
        const isQuote = service.pricingType === "QUOTE";

        return (
          <div className="min-h-screen bg-surface-secondary py-8 sm:py-12">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-8">
              {/* Breadcrumb Navigation */}
                  <nav className="flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
                    <Link href="/" className="hover:text-navy-900 transition">
                      Home
                    </Link>
                    <ChevronRight className="h-3 w-3" />
                      <Link href="/services" className="hover:text-navy-900 transition">
                        {t("Services", "सेवाएं")}
                      </Link>
                      <ChevronRight className="h-3 w-3" />
                        <Link href={`/services/${category.slug}`} className="hover:text-navy-900 transition">
                          {language === "hi" ? category.nameHi : category.nameEn}
                        </Link>
                        <ChevronRight className="h-3 w-3" />
                          <span className="font-semibold text-navy-900 truncate">
                            {language === "hi" ? service.nameHi : service.nameEn}
                          </span>
                        </nav>

                        {/* Demonstration Pricing Notice */}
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

                        {/* Main Details Grid */}
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                                {/* Left Column: Comprehensive Service Information */}
                                <div className="lg:col-span-8 space-y-6">
                                  {/* Header Card */}
                                  <div className="rounded-2xl border border-border bg-white p-6 sm:p-8 shadow-subtle space-y-5">
                                    <div className="space-y-2.5">
                                      <div className="flex flex-wrap items-center gap-2">
                                          <Link
                                            href={`/services/${category.slug}`}
                                            className="text-xs font-semibold text-navy-800 bg-surface-secondary px-2.5 py-1 rounded border border-border hover:bg-slate-200/70 transition"
                                          >
                                            {language === "hi" ? category.nameHi : category.nameEn}
                                      </Link>
                                      {service.popular && (
                    <span className="text-xs font-semibold text-accent bg-orange-50 px-2.5 py-1 rounded border border-orange-200">
                      {t("Most Booked", "सर्वाधिक मांग")}
                    </span>
                                      )}
                                        <span className="text-xs font-semibold text-text-muted bg-surface-secondary px-2.5 py-1 rounded flex items-center gap-1">
                                          <Clock className="h-3 w-3" />
                                          <span>{service.estimatedDuration}</span>
                                        </span>
                                    </div>

                                      <h1 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight leading-tight">
                                        {language === "hi" ? service.nameHi : service.nameEn}
                                      </h1>

                                        <p className="text-xs sm:text-sm text-text-secondary leading-relaxed">
                                          {service.description}
                                        </p>
                                      </div>

                                          {/* Trust Attributes Strip */}
                                          <div className="pt-3 border-t border-border grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                                            <div className="flex items-center gap-2">
                                              <ShieldCheck className="h-4 w-4 text-success shrink-0" />
                                              <span className="text-text-secondary">
                                                {t("Identity & Trade Verified", "पहचान व कौशल सत्यापित")}
                                              </span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                              <Award className="h-4 w-4 text-blue-600 shrink-0" />
                                              <span className="text-text-secondary">
                                                {t("7-Day Quality Warranty", "7-दिन री-सर्विस वारंटी")}
                                              </span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                              <KeyRound className="h-4 w-4 text-accent shrink-0" />
                                              <span className="text-text-secondary">
                                                {t("OTP Secured Handshake", "सुरक्षित OTP हैंडशेक")}
                                              </span>
                                            </div>
                                          </div>
                                      </div>

                                        {/* Inclusions & Exclusions */}
                                        <div className="rounded-2xl border border-border bg-white p-6 sm:p-8 shadow-subtle space-y-6">
                                          <h2 className="text-lg font-bold text-navy-900">
                                            {t("Service Scope & Work Details", "कार्य विवरण एवं नियम")}
                                          </h2>

                                          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                            {/* What's Included */}
                                            <div className="space-y-3">
                                                <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1.5">
                                                  <CheckCircle2 className="h-4 w-4 text-success" />
                                                  <span>{t("What is Included", "क्या शामिल है")}</span>
                                                </h3>
                                                      <ul className="space-y-2 text-xs text-text-secondary">
                                                        {service.included.map((item, idx) => (
                                                          <li key={idx} className="flex items-start gap-2">
                                                            <span className="h-1.5 w-1.5 rounded-full bg-success mt-1.5 shrink-0" />
                                                            <span className="leading-relaxed">{item}</span>
                                                          </li>
                                                        ))}
                                                      </ul>
                                                    </div>

                {/* What's Excluded */ }
                                                    < div className = "space-y-3" >
                                                      <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted flex items-center gap-1.5">
                                                        <XCircle className="h-4 w-4 text-text-muted" />
                                                        <span>{t("What is Excluded", "क्या शामिल नहीं है")}</span>
                                                      </h3>
                                                        <ul className="space-y-2 text-xs text-text-muted">
                                                          {service.excluded && service.excluded.length > 0 ? (
                      service.excluded.map((item, idx) => (
                                                                <li key={idx} className="flex items-start gap-2">
                                                                  <span className="h-1.5 w-1.5 rounded-full bg-slate-300 mt-1.5 shrink-0" />
                                                                  <span className="leading-relaxed">{item}</span>
                                                                </li>
                                                                ))
                                                                ) : (
                                                                <li className="flex items-start gap-2">
                                                                  <span className="h-1.5 w-1.5 rounded-full bg-slate-300 mt-1.5 shrink-0" />
                                                                    <span className="leading-relaxed">
                                                                      {t(
                            "Any hardware spare parts, pipe fittings, or raw materials (quoted upfront before fixing).",
                                                                        "कोई भी नए स्पेयर पार्ट्स अथवा सामग्री (पहले बताकर ही लगाई जाएगी)।"
                                                                      )}
                                                                    </span>
                                                                </li>
                    )}
                                                              </ul>
                </div>
                                                      </div>

                                                          {/* Additional Charges Policy */}
                                                          {service.additionalChargesInfo && (
                <div className="pt-4 border-t border-border/80 text-xs text-text-secondary bg-surface-secondary/50 p-3.5 rounded-xl border border-border/60">
                  <div className="font-bold text-navy-900 mb-0.5">
                    {t("Transparent Additional Charges Policy", "अतिरिक्त शुल्क संबंधी नीति")}
                  </div>
                  <p className="leading-relaxed">
                    {language === "hi" && service.additionalChargesInfoHi
                      ? service.additionalChargesInfoHi
                      : service.additionalChargesInfo}
                  </p>
                </div>
              )}
            </div>

            {/* How It Works for this Service */}
                                                          <div className="rounded-2xl border border-border bg-white p-6 sm:p-8 shadow-subtle space-y-5">
                                                            <h2 className="text-lg font-bold text-navy-900">
                                                              {t("How This Service Is Delivered", "सेवा कैसे संपन्न होती है")}
                                                            </h2>

                                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                                                              <div className="p-3.5 rounded-xl bg-surface-secondary border border-border space-y-1">
                                                                <div className="font-bold text-navy-900">1. {t("Book Online", "ऑनलाइन बुकिंग")}</div>
                                                                <p className="text-text-secondary leading-relaxed">
                                                                  {t(
                                                                    "Select your appointment date, time slot, and provide your Lucknow address.",
                                                                    "तारीख, समय स्लॉट चुनें और अपना लखनऊ का पता दर्ज करें।"
                                                                  )}
                                                                </p>
                                                              </div>

                                                                <div className="p-3.5 rounded-xl bg-surface-secondary border border-border space-y-1">
                                                                  <div className="font-bold text-navy-900">2. {t("Specialist Arrives", "कारीगर का आगमन")}</div>
                                                                  <p className="text-text-secondary leading-relaxed">
                                                                    {t(
                                                                      "Share your 4-digit start OTP with the verified technician to commence work.",
                                                                      "कारीगर आने पर अपना 4-अंकों का स्टार्ट OTP साझा करें।"
                                                                    )}
                                                                  </p>
                                                                </div>

                                                                <div className="p-3.5 rounded-xl bg-surface-secondary border border-border space-y-1">
                                                                  <div className="font-bold text-navy-900">3. {t("Inspection & Work", "कार्य एवं परीक्षण")}</div>
                                                                  <p className="text-text-secondary leading-relaxed">
                                                                    {t(
                                                                      "Task is executed with professional tools and clean-up of the work site.",
                                                                      "कुशलतापूर्वक कार्य संपन्न करने के बाद साफ-सफाई की जाती है।"
                                                                    )}
                                                                  </p>
                                                                </div>

                                                                <div className="p-3.5 rounded-xl bg-surface-secondary border border-border space-y-1">
                                                                  <div className="font-bold text-navy-900">4. {t("Completion OTP & Pay", "संतुष्टि उपरांत भुगतान")}</div>
                                                                  <p className="text-text-secondary leading-relaxed">
                                                                    {t(
                                                                      "Release the completion OTP only after full satisfaction. Pay via UPI or Cash.",
                                                                      "कार्य जांचने के बाद ही कम्प्लीशन OTP दें एवं सुरक्षित भुगतान करें।"
                                                                    )}
                                                                  </p>
                                                                </div>
                                                              </div>
                                                            </div>
                                                          </div>

                                                                    {/* Right Column: Sticky Booking Summary Card */}
                                                                    <div className="lg:col-span-4 sticky top-24 space-y-4">
                                                                      <div className="rounded-2xl border border-border bg-white p-6 shadow-subtle space-y-5">
                                                                        <div className="space-y-1">
                                                                          <div className="flex items-center justify-between text-xs text-text-muted">
                                                                            <span>{t("Pricing Model", "दर प्रकार")}</span>
                                                                            <span className="font-bold text-accent bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
                                                                              {t("Demo Rate", "डेमो दर")}
                                                                            </span>
                                                                          </div>

                                                                          <div className="pt-2">
                                                                            {isQuote ? (
                                                                              <div>
                                                                                <div className="text-xl font-extrabold text-navy-900">
                                                                                  {t("Price after inspection", "निरीक्षण उपरांत तय")}
                                                                                </div>
                                                                                <p className="text-[11px] text-text-muted mt-0.5">
                                                                                  {service.inspectionPrice === 0
                                                                                    ? t("Free on-site estimation", "निशुल्क ऑन-साइट एस्टिमेट")
                                                                                    : t(`Inspection fee: ₹${service.inspectionPrice} (adjusted in bill)`, `निरीक्षण शुल्क: ₹${service.inspectionPrice} (बिल में समायोजित)`)}
                                                                                </p>
                                                                              </div>
                                                                            ) : (
                                                                              <div>
                                                                                <div className="text-3xl font-extrabold text-navy-900">
                                                                                  {formatCurrency(service.price)}
                                                                                  <span className="text-xs text-text-muted font-normal ml-1">
                                                                                    /{service.unit}
                                                                                  </span>
                                                                                </div>
                                                                                <p className="text-[11px] text-text-muted mt-0.5">
                                                                                  {isDailyWage
                                                                                    ? t("Standard 8-hour shift rate", "मानक 8 घंटे की शिफ्ट दर")
                                                                                    : t("Standard labor rate including GST", "मानक लेबर दर")}
                                                                                </p>
                                                                              </div>
                                                                            )}
                                                                          </div>
                                                                        </div>

                                                                            {/* Service Details Snippet */}
                                                                            <div className="space-y-2 pt-3 border-t border-border text-xs">
                                                                              <div className="flex items-center justify-between">
                                                                                <span className="text-text-muted">{t("Service City", "सेवा शहर")}</span>
                                                                                <span className="font-semibold text-navy-900">{selectedCity.name}, UP</span>
                                                                              </div>
                                                                                <div className="flex items-center justify-between">
                                                                                  <span className="text-text-muted">{t("Est. Duration", "अनुमानित समय")}</span>
                                                                                  <span className="font-semibold text-navy-900">{service.estimatedDuration}</span>
                                                                                </div>
                                                                                  <div className="flex items-center justify-between">
                                                                                    <span className="text-text-muted">{t("Quality Warranty", "गुणवत्ता वारंटी")}</span>
                                                                                    <span className="font-semibold text-emerald-700">7 {t("Days", "दिन")}</span>
                                                                                  </div>
                                                                                </div>

                                                                                {/* Proceed to Book CTA Button */}
                                                                                <div className="pt-2 space-y-2">
                                                                                  <Link href={`/book?service=${service.slug}`} className="block">
                                                                                    <Button
                                                                                      variant="accent"
                                                                                      size="lg"
                                                                                      className="w-full font-bold text-sm h-11 justify-center"
                                                                                    >
                                                                                      <span>{t("Proceed to Book Service", "सेवा बुक करने आगे बढ़ें")}</span>
                                                                                      <ArrowRight className="h-4 w-4 ml-1.5" />
                                                                                    </Button>
                                                                                  </Link>

                                                                                      <p className="text-[11px] text-center text-text-muted">
                                                                                        {t("No advance payment required. Pay after service completion.", "अग्रिम भुगतान की आवश्यकता नहीं। कार्य समाप्ति पर भुगतान करें।")}
                                                                                      </p>
                                                                                  </div>

                                                                                  {/* Helpline Quick Contact */}
                                                                                  <div className="pt-3 border-t border-border flex items-center justify-between text-xs text-text-secondary">
                                                                                    <div className="flex items-center gap-1.5">
                                                                                      <PhoneCall className="h-3.5 w-3.5 text-accent" />
                                                                                      <span>{t("Questions?", "कोई प्रश्न?")}</span>
                                                                                    </div>
                                                                                    <a
                                                                                      href="tel:18001235226"
                                                                                      className="font-bold text-navy-900 hover:text-accent transition underline"
                                                                                    >
                                                                                      1800-123-5226
                                                                                    </a>
                                                                                  </div>
                                                                                </div>
                                                                              </div>
                                                                            </div>

                                                                            {/* Related & Complementary Services */}
                                                                            <RelatedServices
                                                                              currentServiceId={service.id}
                                                                              categoryId={category.id}
                                                                            />
                                                                          </div>
                                                                        </div>
                                                                        );
}
