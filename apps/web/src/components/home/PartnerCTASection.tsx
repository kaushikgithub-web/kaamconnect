"use client";

import React from "react";
import Link from "next/link";
import {
  Briefcase,
  CheckCircle,
  Coins,
  ArrowRight,
  TrendingUp,
  Phone,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Button } from "@/components/ui/Button";

export const PartnerCTASection: React.FC = () => {
  const { t } = useLanguage();

  return (
    <section className="py-14 sm:py-20 bg-white border-b border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-navy-800 bg-navy-900 p-8 sm:p-12 text-white shadow-elevated">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            {/* Left Content */}
            <div className="lg:col-span-8 space-y-5">
              <div className="inline-flex items-center gap-2 rounded-md bg-white/10 px-3 py-1 text-xs font-bold text-accent">
                <Briefcase className="h-3.5 w-3.5" />
                <span>{t("PARTNER ONBOARDING — LUCKNOW", "कारीगर पार्टनर आमंत्रण — लखनऊ")}</span>
              </div>

              <h2 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-white">
                {t(
                  "Are You a Skilled Plumber, Mistri, Electrician, or Daily Laborer?",
                  "क्या आप कुशल प्लंबर, मिस्त्री, इलेक्ट्रीशियन अथवा कामगार हैं?"
                )}
              </h2>

              <p className="text-sm sm:text-base text-slate-300 max-w-2xl leading-relaxed">
                {t(
                  "Join KaamConnect as a verified service partner in Lucknow. Get regular bookings in your neighborhood, guaranteed fair pricing, and direct weekly payouts without middleman harassment.",
                  "लखनऊ में कामकनेक्ट से जुड़ें। बिना किसी दलाल के, सीधे अपने मोबाइल पर काम पाएं और अपनी मेहनत का पूरा मेहनताना समय पर अपने बैंक या UPI खाते में प्राप्त करें।"
                )}
              </p>

              {/* Three Real Value Props */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 text-xs">
                <div className="rounded-lg bg-white/5 border border-white/10 p-3.5">
                  <Coins className="h-4 w-4 text-accent mb-1.5" />
                  <div className="font-bold text-white mb-0.5">
                    {t("Fair Published Rates", "सम्मानजनक तय दरें")}
                  </div>
                  <div className="text-slate-300 text-[11px]">
                    {t("Pre-fixed rate cards for all jobs", "ग्राहकों के साथ मोलभाव नहीं")}
                  </div>
                </div>

                <div className="rounded-lg bg-white/5 border border-white/10 p-3.5">
                  <TrendingUp className="h-4 w-4 text-emerald-400 mb-1.5" />
                  <div className="font-bold text-white mb-0.5">
                    {t("Direct Bank / UPI", "सीधा बैंक / UPI भुगतान")}
                  </div>
                  <div className="text-slate-300 text-[11px]">
                    {t("Weekly settlement of earnings", "पारदर्शी साप्ताहिक निपटान")}
                  </div>
                </div>

                <div className="rounded-lg bg-white/5 border border-white/10 p-3.5">
                  <Briefcase className="h-4 w-4 text-blue-400 mb-1.5" />
                  <div className="font-bold text-white mb-0.5">
                    {t("Hyperlocal Jobs", "स्थानीय इलाके में काम")}
                  </div>
                  <div className="text-slate-300 text-[11px]">
                    {t("Within 5-8 km of your home", "घर के पास के इलाकों में काम")}
                  </div>
                </div>
              </div>
            </div>

            {/* Right Action Box */}
            <div className="lg:col-span-4 flex flex-col items-start lg:items-end justify-center">
              <div className="w-full max-w-sm rounded-xl bg-white/5 border border-white/15 p-6 text-center space-y-4">
                <h3 className="text-base font-bold text-white">
                  {t("Free Registration", "निशुल्क पार्टनर रजिस्ट्रेशन")}
                </h3>
                <p className="text-xs text-slate-300">
                  {t(
                    "Submit your contact details, trade experience, and Aadhaar card to start receiving jobs.",
                    "अपने मोबाइल नंबर, काम के अनुभव और आधार कार्ड के साथ आवेदन करें।"
                  )}
                </p>

                <Link href="/provider/register" className="block w-full">
                  <Button
                    variant="accent"
                    size="lg"
                    className="w-full font-bold text-sm h-11 justify-center"
                  >
                    <span>{t("Register as Partner", "पार्टनर रजिस्ट्रेशन करें")}</span>
                    <ArrowRight className="h-4 w-4 ml-1.5" />
                  </Button>
                </Link>

                <div className="pt-2 border-t border-white/10 flex items-center justify-center gap-1.5 text-xs text-slate-300">
                  <Phone className="h-3.5 w-3.5 text-accent" />
                  <span>{t("Partner Helpline: 1800-123-5226", "हेल्पलाइन: 1800-123-5226")}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
