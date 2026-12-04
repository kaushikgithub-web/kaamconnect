import React from "react";
import { BookingWizard } from "@/components/booking/BookingWizard";

interface BookServicePageProps {
  params: {
    serviceId: string;
  };
}

export default function BookServicePage({ params }: BookServicePageProps) {
  return <BookingWizard initialServiceSlug={params.serviceId} />;
}
