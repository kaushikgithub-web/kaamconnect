"use client";

import React from "react";
import {
  MapPin,
  UserCheck,
  KeyRound,
  CreditCard,
  CheckCircle2,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

export const HowItWorksSection: React.FC = () => {
  const { t } = useLanguage();

  const steps = [
    {
      step: "01",
      icon: MapPin,
      titleEn: "Choose Service & Location",
      titleHi: "सेवा व स्थान चुनें",
      descEn:
        "Select your service package (fixed repair, masonry quotation, or daily wage helper) and provide your Lucknow address.",
      descHi:
        "अपनी आवश्यकता अनुसार सेवा (फिक्स रिपेयर, चिनाई कोटेशन या दैनिक हेल्पर) चुनें और अपना लखनऊ का पता दर्ज करें।",
    },
    {
      step: "02",
      icon: UserCheck,
      titleEn: "Nearby Specialist Assigned",
      titleHi: "नजदीकी कारीगर असाइन",
      descEn:
        "A verified craftsman operating in your neighborhood is assigned to your booking with trade experience details.",
      descHi:
        "आपके क्षेत्र में सक्रिय प्रमाणित कारीगर आपकी बुकिंग हेतु निर्धारित किया जाता है।",
    },
    {
      step: "03",
      icon: KeyRound,
      titleEn: "Secure OTP Handshake",
      titleHi: "सुरक्षित OTP हैंडशेक",
      descEn:
        "Share the 4-digit start OTP when the technician arrives, and release the completion OTP only after work is done to your satisfaction.",
      descHi:
        "कारीगर आने पर स्टार्ट OTP दें और काम पूरी संतुष्टि से संपन्न होने पर ही कम्प्लीशन OTP साझा करें।",
    },
    {
      step: "04",
      icon: CreditCard,
      titleEn: "Pay Safely After Service",
      titleHi: "कार्य उपरांत सुरक्षित भुगतान",
      descEn:
        "Pay online via UPI, debit card, or cash after completion. Receive an itemized digital invoice with 7-day re-service warranty.",
      descHi:
        "कार्य पूर्ण होने के बाद UPI या कैश से भुगतान करें। 7 दिन की री-सर्विस वारंटी के साथ पक्का डिजिटल बिल पाएं।",
    },
  ];

  return (
    <section id="how-it-works" className="py-14 sm:py-20 bg-surface-secondary border-b border-border scroll-mt-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-12 space-y-2">
          <span className="text-xs font-bold uppercase tracking-wider text-accent">
            {t("TRANSPARENT PROCESS", "सरल व स्पष्ट प्रक्रिया")}
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight">
            {t("How KaamConnect Works", "कामकनेक्ट कैसे काम करता है")}
          </h2>
          <p className="text-sm text-text-secondary">
            {t(
              "Four simple steps to get skilled, verified repair and construction professionals at your doorstep.",
              "चार सरल चरणों में अपने घर के मरम्मत एवं निर्माण कार्य कराएं।"
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {steps.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="flex flex-col justify-between p-5 rounded-xl bg-white border border-border shadow-2xs hover:shadow-subtle transition duration-150"
              >
                <div>
                  {/* Step Header */}
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-surface-secondary border border-border text-navy-900">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="text-xs font-bold text-navy-900 bg-surface-secondary px-2 py-0.5 rounded">
                      Step {item.step}
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-navy-900 mb-2">
                    {t(item.titleEn, item.titleHi)}
                  </h3>

                  <p className="text-xs text-text-secondary leading-relaxed">
                    {t(item.descEn, item.descHi)}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-border flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                  <span>
                    {item.step === "01"
                      ? t("Published Rates", "मानक दरें")
                      : item.step === "02"
                      ? t("Local Craftsmen", "स्थानीय कारीगर")
                      : item.step === "03"
                      ? t("Two-Step Verification", "दोहरी OTP पुष्टि")
                      : t("7-Day Quality Warranty", "7-दिन री-सर्विस वारंटी")}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
