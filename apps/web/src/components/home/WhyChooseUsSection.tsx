"use client";

import React from "react";
import {
  CreditCard,
  ShieldCheck,
  RotateCcw,
  Clock,
  KeyRound,
  Headphones,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

export const WhyChooseUsSection: React.FC = () => {
  const { t } = useLanguage();

  const benefits = [
    {
      icon: CreditCard,
      titleEn: "Upfront & Standardized Rates",
      titleHi: "पारदर्शी व पूर्व-निर्धारित दरें",
      descEn:
        "No awkward bargaining at your doorstep. Standard services follow clear published prices, and renovation projects receive written itemized quotes.",
      descHi:
        "दरवाजे पर मोलभाव का कोई झंझट नहीं। सभी मानक सेवाओं की दरें पहले से स्पष्ट हैं और बड़े कार्यों हेतु लिखित कोटेशन दिया जाता है।",
    },
    {
      icon: ShieldCheck,
      titleEn: "Verified Identity & Trade Screening",
      titleHi: "पहचान व कौशल सत्यापन",
      descEn:
        "Every technician and mason is onboarded after government identity verification, residential address check, and trade experience review.",
      descHi:
        "सरकारी पहचान पत्र, निवास प्रमाण और कार्य अनुभव की पुष्टि के बाद ही कारीगरों को प्लेटफॉर्म पर जोड़ा जाता है।",
    },
    {
      icon: RotateCcw,
      titleEn: "7-Day Quality Re-service Warranty",
      titleHi: "7 दिनों की री-सर्विस वारंटी",
      descEn:
        "If the serviced problem recurs within 7 days of completion, our verified professional visits again to re-inspect and fix it with zero extra labor charges.",
      descHi:
        "कार्य उपरांत 7 दिनों के भीतर वही समस्या आने पर कारीगर पुनः आकर निशुल्क समाधान करेगा।",
    },
    {
      icon: Clock,
      titleEn: "Scheduled & Prompt Dispatch",
      titleHi: "समयबद्ध एवं त्वरित आगमन",
      descEn:
        "Choose convenient time slots or request prompt same-day service from verified professionals stationed in your Lucknow locality.",
      descHi:
        "अपनी सुविधानुसार समय चुनें अथवा अपने स्थानीय इलाके से त्वरित सेवा प्राप्त करें।",
    },
    {
      icon: KeyRound,
      titleEn: "Customer-Controlled OTP Handshake",
      titleHi: "ग्राहक-नियंत्रित OTP व्यवस्था",
      descEn:
        "Work cannot be completed or billed without your completion OTP, giving you full control over the quality of work before final payment.",
      descHi:
        "आपकी संतुष्टि और कम्प्लीशन OTP के बिना कार्य पूर्ण नहीं माना जाता, जिससे गुणवत्ता पर आपका पूर्ण नियंत्रण रहता है।",
    },
    {
      icon: Headphones,
      titleEn: "Dedicated Customer & Grievance Support",
      titleHi: "समर्पित ग्राहक सहायता केंद्र",
      descEn:
        "Reach our Lucknow operations team via helpline (1800-123-5226) or WhatsApp for prompt resolution of queries or service complaints.",
      descHi:
        "किसी भी सहायता अथवा शिकायत हेतु हमारी समर्पित टीम फोन एवं व्हाट्सएप पर 7 दिन उपलब्ध है।",
    },
  ];

  return (
    <section id="about-us" className="py-14 sm:py-20 bg-white border-b border-border scroll-mt-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-12 space-y-2">
          <span className="text-xs font-bold uppercase tracking-wider text-accent">
            {t("WHY HOMEOWNERS CHOOSE US", "कामकनेक्ट ही क्यों चुनें")}
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight">
            {t("Built for Safety, Quality, and Trust", "सुरक्षा, गुणवत्ता और भरोसे का मानक")}
          </h2>
          <p className="text-sm text-text-secondary">
            {t(
              "We take the uncertainty out of hiring home repair technicians, masonry workers, and domestic helpers.",
              "घरेलू मरम्मत, प्लंबिंग और निर्माण कार्यों के लिए कारीगर ढूंढने की अनिश्चितता को दूर करें।"
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {benefits.map((item, i) => {
            const Icon = item.icon;
            return (
              <div
                key={i}
                className="flex items-start gap-4 p-5 rounded-xl bg-surface-secondary border border-border shadow-2xs hover:bg-white hover:shadow-subtle transition duration-150"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white border border-border text-navy-900 shadow-2xs">
                  <Icon className="h-5 w-5 text-navy-800" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm sm:text-base font-bold text-navy-900">
                    {t(item.titleEn, item.titleHi)}
                  </h3>
                  <p className="text-xs text-text-secondary leading-relaxed">
                    {t(item.descEn, item.descHi)}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
