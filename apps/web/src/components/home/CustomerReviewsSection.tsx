"use client";

import React from "react";
import { CheckCircle2 } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { CUSTOMER_REVIEWS } from "@/lib/constants";
import { RatingStars } from "@/components/ui/RatingStars";

export const CustomerReviewsSection: React.FC = () => {
  const { t } = useLanguage();

  return (
    <section className="py-14 sm:py-20 bg-surface-secondary border-b border-border">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-2xl mx-auto mb-12 space-y-2">
          <span className="text-xs font-bold uppercase tracking-wider text-accent">
            {t("VERIFIED FEEDBACK", "प्रमाणित ग्राहक समीक्षा")}
          </span>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight">
            {t("Customer Stories from Lucknow", "लखनऊ के परिवारों का अनुभव")}
          </h2>
          <p className="text-sm text-text-secondary">
            {t(
              "Real feedback from verified homeowners in Gomti Nagar, Indira Nagar, Alambagh, and Hazratganj.",
              "गोमती नगर, इंदिरा नगर, आलमबाग एवं हजरतगंज के स्थानीय ग्राहकों के वास्तविक अनुभव।"
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {CUSTOMER_REVIEWS.map((review) => (
            <div
              key={review.id}
              className="flex flex-col justify-between rounded-xl border border-border bg-white p-5 shadow-2xs hover:shadow-subtle transition duration-150"
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <RatingStars rating={review.rating} size="sm" showNumber={false} />
                  <span className="text-[11px] text-text-muted">
                    {review.date}
                  </span>
                </div>

                <p className="text-xs text-text-secondary leading-relaxed italic mb-4">
                  &ldquo;{review.comment}&rdquo;
                </p>
              </div>

              <div className="pt-3 border-t border-border">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 shrink-0 rounded-full overflow-hidden bg-slate-100 border border-border">
                    <img
                      src={review.avatar}
                      alt={review.customerName}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="truncate">
                    <h4 className="text-xs font-bold text-navy-900 truncate">
                      {review.customerName}
                    </h4>
                    <p className="text-[11px] text-text-muted truncate">{review.city}</p>
                    <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700 font-medium mt-0.5 truncate">
                      <CheckCircle2 className="h-3 w-3 text-success shrink-0" />
                      <span className="truncate">{review.serviceName}</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
