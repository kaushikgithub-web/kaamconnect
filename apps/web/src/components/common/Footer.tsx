"use client";

import React from "react";
import Link from "next/link";
import {
  ShieldCheck,
  Phone,
  Mail,
  MapPin,
  Award,
  CheckCircle2,
  KeyRound,
  FileText,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { SERVICE_CATEGORIES, LUCKNOW_LOCALITIES } from "@/lib/constants";
import { Logo } from "@/components/common/Logo";

export const Footer: React.FC = () => {
  const { t, language } = useLanguage();

  return (
    <footer className="border-t border-border bg-navy-900 text-slate-300">
      {/* Policy & Trust Attributes Strip */}
      <div className="border-b border-navy-800 bg-navy-950/60 py-6">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/5 border border-white/10 text-emerald-400">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h4 className="text-xs font-bold text-white">
                  {t("Verified Identity & Skills", "पहचान व कौशल सत्यापित")}
                </h4>
                <p className="text-[11px] text-slate-400">
                  {t("Document check & trade review", "पहचान पत्र व कार्य कुशलता जांच")}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/5 border border-white/10 text-accent">
                <FileText className="h-5 w-5" />
              </div>
              <div>
                <h4 className="text-xs font-bold text-white">
                  {t("Transparent Published Rates", "पारदर्शी मानक दरें")}
                </h4>
                <p className="text-[11px] text-slate-400">
                  {t("No surprise charges or bargaining", "पूर्व-निर्धारित स्पष्ट रेट कार्ड")}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/5 border border-white/10 text-blue-400">
                <Award className="h-5 w-5" />
              </div>
              <div>
                <h4 className="text-xs font-bold text-white">
                  {t("7-Day Re-Service Warranty", "7-दिन री-सर्विस वारंटी")}
                </h4>
                <p className="text-[11px] text-slate-400">
                  {t("Free rework if same defect recurs", "वही समस्या आने पर पुनः सुधार")}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/5 border border-white/10 text-amber-400">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h4 className="text-xs font-bold text-white">
                  {t("Two-Step OTP Security", "दोहरी OTP सुरक्षा")}
                </h4>
                <p className="text-[11px] text-slate-400">
                  {t("Start OTP and completion verification", "काम संतुष्टि के बाद ही अंतिम पुष्टि")}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Footer Links */}
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-5">
          {/* Brand & Location Column */}
          <div className="lg:col-span-2 space-y-4">
            <div className="inline-flex items-center rounded-lg bg-white px-3 py-1.5 shadow-2xs">
              <Logo variant="full" size="sm" href="/" />
            </div>

            <p className="text-xs leading-relaxed text-slate-400 max-w-sm">
              {t(
                "KaamConnect is a hyperlocal home and construction services marketplace connecting verified tradespeople, technicians, mistris, and laborers with residential households in Lucknow.",
                "कामकनेक्ट लखनऊ में सत्यापित कारीगरों, तकनीशियनों, मिस्त्रियों एवं दैनिक मजदूरों को सीधे स्थानीय परिवारों से जोड़ने वाला भरोसेमंद मंच है।"
              )}
            </p>

            <div className="pt-2 space-y-2 text-xs text-slate-300">
              <div className="flex items-center gap-2">
                <Phone className="h-3.5 w-3.5 text-accent shrink-0" />
                <span>1800-123-5226 (Toll-Free, 8 AM - 8 PM)</span>
              </div>
              <div className="flex items-center gap-2">
                <Mail className="h-3.5 w-3.5 text-accent shrink-0" />
                <span>support@kaamconnect.in</span>
              </div>
              <div className="flex items-start gap-2">
                <MapPin className="h-3.5 w-3.5 text-accent shrink-0 mt-0.5" />
                <span>Vibhuti Khand, Gomti Nagar, Lucknow, Uttar Pradesh 226010</span>
              </div>
            </div>
          </div>

          {/* Popular Services */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-white">
              {t("Popular Trades", "प्रमुख सेवाएं")}
            </h3>
            <ul className="mt-3.5 space-y-2 text-xs text-slate-400">
              {SERVICE_CATEGORIES.slice(0, 6).map((cat) => (
                <li key={cat.id}>
                  <Link
                    href={`/services/${cat.slug}`}
                    className="hover:text-white transition"
                  >
                    {language === "hi" ? cat.nameHi : cat.nameEn}
                  </Link>
                </li>
              ))}
              <li>
                <Link
                  href="/services"
                  className="text-accent hover:underline font-semibold block pt-1"
                >
                  {t("View All 12 Categories →", "सभी 12 श्रेणियां देखें →")}
                </Link>
              </li>
            </ul>
          </div>

          {/* For Professionals */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-white">
              {t("For Professionals", "कारीगरों के लिए")}
            </h3>
            <ul className="mt-3.5 space-y-2 text-xs text-slate-400">
              <li>
                <Link
                  href="/provider/register"
                  className="text-accent hover:underline font-semibold transition"
                >
                  {t("Register as Partner", "पार्टनर रजिस्ट्रेशन")}
                </Link>
              </li>
              <li>
                <Link
                  href="/provider/dashboard"
                  className="hover:text-white transition"
                >
                  {t("Partner Dashboard", "कारीगर पोर्टल")}
                </Link>
              </li>
              <li>
                <Link href="/help" className="hover:text-white transition">
                  {t("Partner Guidelines", "पार्टनर नियम व शर्तें")}
                </Link>
              </li>
              <li>
                <Link href="/admin" className="text-slate-500 hover:text-slate-400 transition">
                  Admin Console
                </Link>
              </li>
            </ul>
          </div>

          {/* Lucknow Service Localities */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-white">
              {t("Lucknow Hub Localities", "लखनऊ सेवा क्षेत्र")}
            </h3>
            <div className="mt-3.5 flex flex-wrap gap-1.5">
              {LUCKNOW_LOCALITIES.map((loc) => (
                <span
                  key={loc.pin}
                  className="rounded bg-navy-950 px-2 py-1 text-[11px] text-slate-300 border border-navy-800"
                >
                  {loc.name}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Legal & Grievance Bar */}
      <div className="border-t border-navy-800 bg-navy-950 py-5 text-xs text-slate-400">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 sm:flex-row sm:px-6 lg:px-8">
          <p>© {new Date().getFullYear()} KaamConnect Technologies Pvt. Ltd. Lucknow, UP.</p>
          <div className="flex flex-wrap items-center justify-center gap-5 text-slate-400">
            <Link href="/help" className="hover:text-white transition">
              Privacy Policy
            </Link>
            <Link href="/help" className="hover:text-white transition">
              Terms of Service
            </Link>
            <Link href="/help" className="hover:text-white transition">
              Grievance Redressal
            </Link>
            <Link href="/help" className="hover:text-white transition">
              Refund & Cancellation
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
};
