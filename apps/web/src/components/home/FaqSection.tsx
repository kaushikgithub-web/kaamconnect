"use client";

import React, { useState } from "react";
import { ChevronDown, HelpCircle } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { FAQ_ITEMS } from "@/lib/constants";

export const FaqSection: React.FC = () => {
  const { t, language } = useLanguage();
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  const toggleFaq = (index: number) => {
    setOpenIndex(openIndex === index ? null : index);
  };

  return (
    <section className="py-14 sm:py-20 bg-white border-b border-border">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-12 space-y-2">
          <span className="text-xs font-bold uppercase tracking-wider text-accent">
            {t("HELP & CLARITY", "प्रायः पूछे जाने वाले प्रश्न")}
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight">
            {t("Frequently Asked Questions", "अक्सर पूछे जाने वाले सवाल")}
          </h2>
          <p className="text-sm text-text-secondary">
            {t(
              "Clear answers regarding pricing, service warranty, OTP security, and our Lucknow coverage.",
              "रेटिंग, री-सर्विस वारंटी, OTP सुरक्षा और लखनऊ सेवा क्षेत्र से जुड़े आपके सवालों के जवाब।"
            )}
          </p>
        </div>

        {/* FAQ Accordion List */}
        <div className="space-y-3">
          {FAQ_ITEMS.map((item, index) => {
            const isOpen = openIndex === index;
            return (
              <div
                key={index}
                className="rounded-xl border border-border bg-surface-secondary/50 overflow-hidden transition-colors"
              >
                <button
                  onClick={() => toggleFaq(index)}
                  className="w-full flex items-center justify-between p-4 sm:p-5 text-left text-sm sm:text-base font-bold text-navy-900 hover:text-accent transition-colors"
                  aria-expanded={isOpen}
                >
                  <span className="pr-4">
                    {language === "hi" ? item.questionHi : item.questionEn}
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-text-muted transition-transform duration-200 ${
                      isOpen ? "rotate-180 text-accent" : ""
                    }`}
                  />
                </button>

                {isOpen && (
                  <div className="px-4 sm:px-5 pb-5 pt-1 text-xs sm:text-sm text-text-secondary leading-relaxed border-t border-border/40">
                    <p>{language === "hi" ? item.answerHi : item.answerEn}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Need More Assistance Banner */}
        <div className="mt-8 p-4 rounded-xl bg-surface-secondary border border-border flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-text-secondary">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-accent shrink-0" />
            <span>
              {t(
                "Have a specific question about your booking or repair?",
                "क्या आपके पास अपनी बुकिंग से जुड़ा कोई अन्य सवाल है?"
              )}
            </span>
          </div>
          <a
            href="tel:18001235226"
            className="font-bold text-navy-900 hover:text-accent transition underline shrink-0"
          >
            {t("Call Helpline: 1800-123-5226", "हेल्पलाइन पर कॉल करें: 1800-123-5226")}
          </a>
        </div>
      </div>
    </section>
  );
};
