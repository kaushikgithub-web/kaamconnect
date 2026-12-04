"use client";

import React from "react";
import Link from "next/link";
import { Lock, LogIn, UserPlus, Sparkles, Shield, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";

interface ProtectedCustomerViewProps {
  children: React.ReactNode;
  pageTitle?: string;
  pageDescription?: string;
}

export const ProtectedCustomerView: React.FC<ProtectedCustomerViewProps> = ({
  children,
  pageTitle,
  pageDescription,
}) => {
  const { t } = useLanguage();
  const { isLoggedIn, isLoading, login } = useAuth();

  if (isLoading) {
    return null;
  }

  if (isLoggedIn) {
    return <>{children}</>;
  }

  // Signed out prompt
  return (
    <div className="min-h-[70vh] bg-surface-secondary flex items-center justify-center p-4 sm:p-6 py-12">
      <div className="w-full max-w-md rounded-3xl border border-border bg-white p-8 shadow-card text-center space-y-5 animate-in fade-in duration-200">
        <div className="mx-auto h-16 w-16 rounded-2xl bg-orange-50 text-accent flex items-center justify-center border border-orange-200">
          <Lock className="h-8 w-8" />
        </div>

        <div className="space-y-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-accent bg-orange-50 border border-orange-200 px-2.5 py-0.5 rounded-full">
            <Shield className="h-3 w-3" />
            {t("Customer Account Access", "ग्राहक खाता सुरक्षा")}
          </span>
          <h2 className="text-xl sm:text-2xl font-black text-navy-950 tracking-tight">
            {pageTitle || t("Sign In to Access This Page", "इस पृष्ठ पर जाने हेतु लॉगिन करें")}
          </h2>
          <p className="text-xs sm:text-sm text-text-muted leading-relaxed">
            {pageDescription ||
              t(
                "Please sign in with your registered mobile number to manage your personal details, saved addresses, and payment methods.",
                "अपनी व्यक्तिगत जानकारी, सुरक्षित पते और भुगतान विधियां देखने हेतु कृपया अपने मोबाइल नंबर से लॉगिन करें।"
              )}
          </p>
        </div>

        <div className="space-y-2.5 pt-2">
          <Link href="/login" className="block w-full">
            <Button
              variant="default"
              size="lg"
              className="w-full font-bold rounded-2xl gap-2 justify-center"
            >
              <LogIn className="h-4 w-4" />
              <span>{t("Sign In to Account", "खाते में लॉगिन करें")}</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>

          <Link href="/register" className="block w-full">
            <Button
              variant="outline"
              size="lg"
              className="w-full font-bold rounded-2xl gap-2 justify-center"
            >
              <UserPlus className="h-4 w-4" />
              <span>{t("Create New Account", "नया खाता बनाएं")}</span>
            </Button>
          </Link>
        </div>

        {/* Quick Demo Sign-in for immediate testing */}
        <div className="pt-4 border-t border-border/80 space-y-2 text-left bg-surface-secondary/70 -mx-8 -mb-8 p-6 rounded-b-3xl">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-navy-950 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              <span>{t("Developer & Tester Shortcut", "डेमो टेस्टिंग शॉर्टकट")}</span>
            </span>
            <span className="text-[10px] text-text-muted font-mono">
              Dr. Rajeshwar Saxena
            </span>
          </div>
          <p className="text-[11px] text-text-muted">
            {t(
              "Click below to restore the active demo session instantly without retyping credentials.",
              "क्रेडेंशियल टाइप किए बिना डेमो सत्र पुनः शुरू करने के लिए नीचे क्लिक करें।"
            )}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => login("9811122334")}
            className="w-full text-xs font-semibold rounded-xl bg-white border-border hover:bg-slate-50 text-navy-900 justify-center h-9"
          >
            <span>{t("Quick Demo Sign-In (1-Click)", "त्वरित डेमो लॉगिन (1-क्लिक)")}</span>
          </Button>
        </div>
      </div>
    </div>
  );
};
