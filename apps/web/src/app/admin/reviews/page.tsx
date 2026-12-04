"use client";

import React, { useState } from "react";
import {
  Star,
  ShieldCheck,
  CheckCircle2,
  Trash2,
  Sparkles,
} from "lucide-react";
import { CUSTOMER_REVIEWS } from "@/lib/constants";
import { RatingStars } from "@/components/ui/RatingStars";
import { Button } from "@/components/ui/Button";

export default function AdminReviewsPage() {
  const [reviews, setReviews] = useState(
    CUSTOMER_REVIEWS.map((r) => ({ ...r, isFeatured: true }))
  );

  const toggleFeatured = (id: string) => {
    setReviews(
      reviews.map((r) =>
        r.id === id ? { ...r, isFeatured: !r.isFeatured } : r
      )
    );
  };

  const removeReview = (id: string) => {
    setReviews(reviews.filter((r) => r.id !== id));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Customer Reviews & Testimonials</h1>
          <p className="text-xs text-slate-500">
            Moderate submitted customer reviews, detect spam/abuse, and feature top feedback on the homepage.
          </p>
        </div>
      </div>

      <div className="space-y-4">
        {reviews.map((rev) => (
          <div
            key={rev.id}
            className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-3"
          >
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-navy-950">{rev.customerName}</h4>
                <p className="text-xs text-slate-500">{rev.city} • {rev.serviceName}</p>
              </div>
              <div className="text-right">
                <RatingStars rating={rev.rating} size="sm" />
                <span className="text-[10px] text-slate-400 block mt-0.5">{rev.date}</span>
              </div>
            </div>

            <p className="text-xs text-slate-700 bg-slate-50 p-3 rounded-2xl border border-slate-100 italic">
              &ldquo;{rev.comment}&rdquo;
            </p>

            <div className="pt-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-emerald-600 flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Verified Customer Booking</span>
              </span>

              <div className="flex gap-2">
                <Button
                  onClick={() => toggleFeatured(rev.id)}
                  variant={rev.isFeatured ? "default" : "outline"}
                  size="sm"
                  className="rounded-xl text-xs"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{rev.isFeatured ? "Featured on Home" : "Pin to Home"}</span>
                </Button>
                <Button
                  onClick={() => removeReview(rev.id)}
                  variant="outline"
                  size="sm"
                  className="rounded-xl text-xs text-red-600 hover:bg-red-50 border-red-200"
                >
                  Hide
                </Button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
