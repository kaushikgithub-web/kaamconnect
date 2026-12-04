import React from "react";
import { HeroSection } from "@/components/home/HeroSection";
import { PopularCategories } from "@/components/home/PopularCategories";
import { HowItWorksSection } from "@/components/home/HowItWorksSection";
import { PopularServicesSection } from "@/components/home/PopularServicesSection";
import { WhyChooseUsSection } from "@/components/home/WhyChooseUsSection";
import { VerifiedPartnersSection } from "@/components/home/VerifiedPartnersSection";
import { PartnerCTASection } from "@/components/home/PartnerCTASection";
import { CustomerReviewsSection } from "@/components/home/CustomerReviewsSection";
import { FaqSection } from "@/components/home/FaqSection";

export default function HomePage() {
  return (
    <div className="flex flex-col min-h-screen bg-white">
      {/* 1. Two-Column Hero Section */}
      <HeroSection />

      {/* 2. 12 Verified Service Categories */}
      <PopularCategories />

      {/* 3. 4-Step How It Works Section */}
      <HowItWorksSection />

      {/* 4. Popular Standard Home Services Packages */}
      <PopularServicesSection />

      {/* 5. Why Choose KaamConnect (Policy & Trust) */}
      <WhyChooseUsSection />

      {/* 6. Top-Rated Local Professionals in Lucknow */}
      <VerifiedPartnersSection />

      {/* 7. Dignified Service Partner Onboarding CTA */}
      <PartnerCTASection />

      {/* 8. Verified Customer Reviews from Lucknow */}
      <CustomerReviewsSection />

      {/* 9. Interactive FAQ Accordion */}
      <FaqSection />
    </div>
  );
}
