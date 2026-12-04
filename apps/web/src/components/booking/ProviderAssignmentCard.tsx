"use client";

import React, { useState } from "react";
import {
  User,
  ShieldCheck,
  PhoneCall,
  Clock,
  Star,
  Award,
  AlertCircle,
  MessageSquare,
  CheckCircle2,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Booking } from "@/types";
import { Button } from "@/components/ui/Button";

interface ProviderAssignmentCardProps {
  booking: Booking;
}

export const ProviderAssignmentCard: React.FC<ProviderAssignmentCardProps> = ({
  booking,
}) => {
  const { t, language } = useLanguage();
  const [showSimulatedCallModal, setShowSimulatedCallModal] = useState(false);

  const hasProvider = Boolean(booking.providerName);

  if (!hasProvider) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-surface-secondary/60 p-5 sm:p-6 text-center space-y-3">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600 border border-amber-200">
          <Clock className="h-6 w-6 animate-pulse" />
        </div>
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-navy-900">
            {t(
              "Your booking is awaiting professional assignment.",
              "आपकी बुकिंग हेतु कुशल कारीगर असाइन होना शेष है।"
            )}
          </h3>
          <p className="text-xs text-text-secondary max-w-sm mx-auto leading-relaxed">
            {t(
              "Our operations desk is matching verified Lucknow professionals in your locality. You will receive an SMS and tracking update once assigned.",
              "हमारे स्थानीय संचालन केंद्र द्वारा आपके क्षेत्र में उपलब्ध सत्यापित कारीगरों का मिलान किया जा रहा है। असाइन होते ही आपको सूचना मिलेगी।"
            )}
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border border-border text-[11px] font-semibold text-text-secondary">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          <span>{t("Locality: ", "क्षेत्र: ")}{booking.address.area}, Lucknow</span>
        </div>
      </div>
    );
  }

  const providerName = booking.providerName || "Assigned Technician";
  const providerRating = booking.providerRating || 4.8;
  const providerExp = booking.providerExperience || "7+ Years in Lucknow";
  const providerSkills = booking.providerSkills || ["Certified Technician", "Verified Identity"];
  const providerPhoto =
    booking.providerPhoto ||
    "https://images.unsplash.com/photo-1540569014015-19a7be504e3a?w=150&auto=format&fit=crop&q=80";

  return (
    <div className="rounded-2xl border border-border bg-white p-5 sm:p-6 shadow-subtle space-y-4">
      {/* Header with Sample Disclaimer */}
      <div className="flex items-center justify-between pb-3 border-b border-border">
        <div>
          <span className="text-[10px] uppercase font-bold text-text-muted block">
            {t("ASSIGNED PROFESSIONAL", "असाइन किया गया कारीगर")}
          </span>
          <h3 className="text-sm font-bold text-navy-900">{providerName}</h3>
        </div>
        <span className="text-[10px] font-semibold text-accent bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
          {t("Sample Profile (Demo)", "सैंपल प्रोफाइल (डेमो)")}
        </span>
      </div>

      {/* Profile Details */}
      <div className="flex items-start gap-4">
        <div className="relative h-14 w-14 rounded-2xl overflow-hidden border border-border bg-slate-100 shrink-0">
          <img
            src={providerPhoto}
            alt={providerName}
            className="h-full w-full object-cover"
          />
          <div className="absolute bottom-0 right-0 p-0.5 bg-emerald-600 text-white rounded-tl-md">
            <ShieldCheck className="h-3 w-3" />
          </div>
        </div>

        <div className="space-y-1 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-navy-900 text-sm">{providerName}</span>
            <span className="inline-flex items-center gap-0.5 font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 text-[10px]">
              <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
              <span>{providerRating} (Sample)</span>
            </span>
          </div>

          <div className="text-text-secondary flex items-center gap-1.5">
            <Award className="h-3.5 w-3.5 text-blue-600 shrink-0" />
            <span>{providerExp}</span>
          </div>

          {/* Skill tags */}
          <div className="flex flex-wrap gap-1 pt-1">
            {providerSkills.map((skill, idx) => (
              <span
                key={idx}
                className="px-2 py-0.5 rounded bg-surface-secondary text-text-secondary text-[10px] border border-border"
              >
                {skill}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Contact Placeholder Action */}
      <div className="pt-2 border-t border-border flex items-center justify-between gap-3">
        <div className="text-[11px] text-text-muted leading-tight">
          {t(
            "Technician calls prior to arrival to confirm directions.",
            "रवानगी से पूर्व कारीगर आपको फोन कर मार्ग की पुष्टि करेगा।"
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setShowSimulatedCallModal(true)}
          className="text-xs font-semibold gap-1.5 shrink-0"
        >
          <PhoneCall className="h-3.5 w-3.5 text-accent" />
          <span>{t("Call Pro (Demo)", "संपर्क करें (डेमो)")}</span>
        </Button>
      </div>

      {/* Simulated Call Modal */}
      {showSimulatedCallModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-floating space-y-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600 border border-blue-200">
              <PhoneCall className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h4 className="text-base font-bold text-navy-900">
                {t("Demonstration Contact Protocol", "सांकेतिक संपर्क सिमुलेशन")}
              </h4>
              <p className="text-xs text-text-secondary leading-relaxed">
                {t(
                  `In commercial production, phone masking connects you securely with ${providerName} without exposing personal numbers. In this demo, no phone call is triggered.`,
                  `वाणिज्यिक सेवा में फोन मास्किंग द्वारा आपका नंबर सुरक्षित रखते हुए ${providerName} से संपर्क कराया जाता है। यह केवल एक डेमो है।`
                )}
              </p>
            </div>
            <Button
              variant="default"
              size="sm"
              onClick={() => setShowSimulatedCallModal(false)}
              className="w-full font-bold text-xs"
            >
              {t("Understood", "ठीक है")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
