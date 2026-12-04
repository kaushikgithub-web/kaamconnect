"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { BookingWizard } from "@/components/booking/BookingWizard";

function BookPageContent() {
  const searchParams = useSearchParams();
  const serviceSlug = searchParams.get("service") || undefined;

  return <BookingWizard initialServiceSlug={serviceSlug} />;
}

export default function BookPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-surface-secondary flex items-center justify-center p-6 text-sm text-text-muted">
          Loading booking form...
        </div>
      }
    >
      <BookPageContent />
    </Suspense>
  );
}
