"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  CreditCard,
  Smartphone,
  Plus,
  ArrowLeft,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Lock,
  Banknote,
  Check,
  Loader2,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Button } from "@/components/ui/Button";
import { PaymentMethodCard } from "@/components/customer/PaymentMethodCard";
import { AddPaymentMethodModal } from "@/components/customer/AddPaymentMethodModal";
import {
  getDemoPaymentMethods,
  saveDemoPaymentMethod,
  deleteDemoPaymentMethod,
  setDefaultPaymentMethod,
} from "@/lib/storage";
import { ProtectedCustomerView } from "@/components/customer/ProtectedCustomerView";
import type { DemoPaymentMethod } from "@/types";

export default function CustomerPaymentMethodsPage() {
  const { t } = useLanguage();

  const [methods, setMethods] = useState<DemoPaymentMethod[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Modal states
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [methodToDelete, setMethodToDelete] = useState<DemoPaymentMethod | null>(
    null
  );

  // Notification feedback
  const [notification, setNotification] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadMethods = () => {
    const list = getDemoPaymentMethods();
    setMethods(list);
    setIsLoading(false);
  };

  useEffect(() => {
    loadMethods();
  }, []);

  const showNotification = (type: "success" | "error", text: string) => {
    setNotification({ type, text });
    setTimeout(() => setNotification(null), 4000);
  };

  // Add submission
  const handleAddMethod = (
    data: Omit<DemoPaymentMethod, "id" | "createdAt">
  ) => {
    setIsSaving(true);
    setTimeout(() => {
      try {
        saveDemoPaymentMethod(data);
        loadMethods();
        setIsAddModalOpen(false);
        setIsSaving(false);
        showNotification(
          "success",
          data.type === "CARD"
            ? t(
                "Demo card added successfully.",
                "डेमो कार्ड सफलतापूर्वक जोड़ दिया गया।"
              )
            : t(
                "Demo UPI ID added successfully.",
                "डेमो UPI आईडी सफलतापूर्वक जोड़ दी गई।"
              )
        );
      } catch {
        setIsSaving(false);
        showNotification(
          "error",
          t(
            "Failed to save payment method. Please try again.",
            "भुगतान विधि सहेजने में विफल। कृपया पुनः प्रयास करें।"
          )
        );
      }
    }, 250);
  };

  // Delete handler
  const handleConfirmDelete = () => {
    if (!methodToDelete) return;
    const success = deleteDemoPaymentMethod(methodToDelete.id);
    if (success) {
      loadMethods();
      showNotification(
        "success",
        t(
          "Payment method removed successfully.",
          "भुगतान विधि हटा दी गई।"
        )
      );
    } else {
      showNotification(
        "error",
        t("Could not remove payment method.", "भुगतान विधि हटाई नहीं जा सकी।")
      );
    }
    setMethodToDelete(null);
  };

  // Set default handler
  const handleSetDefault = (method: DemoPaymentMethod) => {
    const success = setDefaultPaymentMethod(method.id);
    if (success) {
      loadMethods();
      showNotification(
        "success",
        t(
          method.type === "CARD"
            ? `${method.cardNetwork} (•••• ${method.last4}) set as default.`
            : `${method.upiId} set as default.`,
          "डिफ़ॉल्ट भुगतान विधि अपडेट हो गई।"
        )
      );
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-surface-secondary flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-text-muted" />
      </div>
    );
  }

  const cardsList = methods.filter((m) => m.type === "CARD");
  const upiList = methods.filter((m) => m.type === "UPI");

  return (
    <ProtectedCustomerView
      pageTitle={t("Saved Payment Methods", "सुरक्षित भुगतान विधियां")}
      pageDescription={t(
        "Please sign in with your registered mobile number to manage your saved payment options.",
        "अपनी सुरक्षित भुगतान विधियां देखने और प्रबंधित करने के लिए कृपया अपने पंजीकृत मोबाइल नंबर से लॉगिन करें।"
      )}
    >
      <div className="min-h-screen bg-surface-secondary pb-24 md:pb-12">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
        {/* Navigation Breadcrumb */}
        <div className="flex items-center justify-between">
          <Link
            href="/profile"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-secondary hover:text-navy-900 transition"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t("Back to Profile", "प्रोफाइल पर वापस")}</span>
          </Link>

          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
            <ShieldCheck className="h-3 w-3" />
            {t("Demo Sandbox Security", "डेमो सैंडबॉक्स सुरक्षा")}
          </span>
        </div>

        {/* Page Title & Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-5">
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight flex items-center gap-2.5">
              <CreditCard className="h-6 w-6 text-accent" />
              <span>{t("Saved Payment Methods", "सुरक्षित भुगतान विधियां")}</span>
            </h1>
            <p className="text-xs sm:text-sm text-text-muted">
              {t(
                "Manage saved demo cards and UPI IDs for seamless booking approvals across Lucknow.",
                "लखनऊ में त्वरित बुकिंग स्वीकृति हेतु सुरक्षित कार्ड व UPI आईडी का प्रबंधन करें।"
              )}
            </p>
          </div>

          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => setIsAddModalOpen(true)}
            className="font-bold gap-1.5 rounded-xl shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>{t("Add Payment Method", "भुगतान विधि जोड़ें")}</span>
          </Button>
        </div>

        {/* Feedback Banner */}
        {notification && (
          <div
            className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-semibold animate-in fade-in slide-in-from-top-2 ${
              notification.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-red-50 border-red-200 text-red-700"
            }`}
          >
            {notification.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{notification.text}</span>
          </div>
        )}

        {/* Supported Payment Channels strip */}
        <div className="rounded-2xl border border-border bg-white p-5 shadow-card space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
            {t("Accepted Payment Modes in Lucknow Hub", "लखनऊ में स्वीकृत भुगतान माध्यम")}
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* 1. UPI */}
            <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-secondary/70 border border-border/70">
              <div className="h-8 w-8 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0 border border-indigo-200">
                <Smartphone className="h-4 w-4" />
              </div>
              <div className="space-y-0.5">
                <span className="text-xs font-bold text-navy-950 block">
                  UPI Instant Pay
                </span>
                <p className="text-[11px] text-text-muted leading-relaxed">
                  Google Pay, PhonePe, Paytm, BHIM, and all bank UPI handles.
                </p>
              </div>
            </div>

            {/* 2. Cards */}
            <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-secondary/70 border border-border/70">
              <div className="h-8 w-8 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0 border border-blue-200">
                <CreditCard className="h-4 w-4" />
              </div>
              <div className="space-y-0.5">
                <span className="text-xs font-bold text-navy-950 block">
                  Credit & Debit Cards
                </span>
                <p className="text-[11px] text-text-muted leading-relaxed">
                  Visa, Mastercard, RuPay domestic cards with zero surcharge.
                </p>
              </div>
            </div>

            {/* 3. Cash on Delivery */}
            <div className="flex items-start gap-3 p-3 rounded-xl bg-surface-secondary/70 border border-border/70">
              <div className="h-8 w-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0 border border-emerald-200">
                <Banknote className="h-4 w-4" />
              </div>
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-navy-950">
                    Pay After Service (COD)
                  </span>
                  <span className="text-[9px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded">
                    Popular
                  </span>
                </div>
                <p className="text-[11px] text-text-muted leading-relaxed">
                  Cash or direct QR code pay after job inspection and complete satisfaction.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Empty State */}
        {methods.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-border bg-white p-12 text-center shadow-card space-y-4">
            <div className="mx-auto h-14 w-14 rounded-2xl bg-surface-secondary flex items-center justify-center text-text-muted">
              <CreditCard className="h-7 w-7 text-text-muted" />
            </div>
            <div className="max-w-sm mx-auto space-y-1.5">
              <h3 className="text-base font-bold text-navy-950">
                {t("No Saved Payment Methods", "कोई सुरक्षित भुगतान विधि नहीं है")}
              </h3>
              <p className="text-xs text-text-muted leading-relaxed">
                {t(
                  "Add a demo card or UPI handle to simulate streamlined checkout authorizations. Real payments on KaamConnect can also be paid via Cash after service.",
                  "त्वरित चेकआउट हेतु डेमो कार्ड या UPI आईडी जोड़ें। सेवा पूर्ण होने पर नकद भुगतान (COD) का विकल्प भी उपलब्ध रहता है।"
                )}
              </p>
            </div>
            <div className="pt-2">
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => setIsAddModalOpen(true)}
                className="font-bold gap-1.5 rounded-xl"
              >
                <Plus className="h-4 w-4" />
                <span>{t("Add Demo Payment Method", "डेमो भुगतान विधि जोड़ें")}</span>
              </Button>
            </div>
          </div>
        ) : (
          /* Payment Methods Lists */
          <div className="space-y-6">
            {/* Cards section */}
            {cardsList.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-bold text-navy-900 uppercase tracking-wider flex items-center gap-1.5">
                    <CreditCard className="h-3.5 w-3.5 text-blue-600" />
                    <span>
                      {t("Saved Cards", "सुरक्षित कार्ड")} ({cardsList.length})
                    </span>
                  </h3>
                  <span className="text-[11px] text-text-muted">
                    {t("Masked •••• Display Only", "केवल अंतिम 4 अंक प्रदर्शित")}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {cardsList.map((card) => (
                    <PaymentMethodCard
                      key={card.id}
                      method={card}
                      onDelete={(m) => setMethodToDelete(m)}
                      onSetDefault={handleSetDefault}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* UPI section */}
            {upiList.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-bold text-navy-900 uppercase tracking-wider flex items-center gap-1.5">
                    <Smartphone className="h-3.5 w-3.5 text-indigo-600" />
                    <span>
                      {t("Saved UPI Accounts", "सुरक्षित UPI खाते")} ({upiList.length})
                    </span>
                  </h3>
                  <span className="text-[11px] text-text-muted">
                    {t("PIN Authorized on Device", "डिवाइस पर पिन अधिकृत")}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {upiList.map((upi) => (
                    <PaymentMethodCard
                      key={upi.id}
                      method={upi}
                      onDelete={(m) => setMethodToDelete(m)}
                      onSetDefault={handleSetDefault}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Security & Demo Sandbox Notice */}
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-[11px] text-emerald-900 leading-relaxed space-y-1.5">
          <div className="flex items-center gap-2 font-bold text-emerald-950">
            <Lock className="h-4 w-4 text-emerald-700" />
            <span>
              {t(
                "Demo Sandbox Notice — No Real Payment Processing",
                "डेमो सैंडबॉक्स सूचना — कोई वास्तविक भुगतान प्रक्रिया नहीं"
              )}
            </span>
          </div>
          <p>
            {t(
              "Demo only — no real payment details (full 16-digit card numbers, CVVs/CVCs, card PINs, banking passwords, or OTPs) are requested, stored, or processed. All entries here are client-side demonstration records designed to showcase the customer interface.",
              "केवल डेमो — कोई भी वास्तविक वित्तीय विवरण (पूर्ण 16-अंकीय कार्ड नंबर, सीवीवी, कार्ड पिन, बैंकिंग पासवर्ड या ओटीपी) न तो मांगे जाते हैं और न ही सहेजे जाते हैं। यह केवल ग्राहक इंटरफ़ेस प्रदर्शन हेतु स्थानीय डेमो है।"
            )}
          </p>
        </div>
      </div>

      {/* Add Payment Method Modal */}
      <AddPaymentMethodModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onAdd={handleAddMethod}
        isSubmitting={isSaving}
      />

      {/* Delete Confirmation Modal */}
      {methodToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/40 p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-elevated space-y-4 text-center">
            <div className="mx-auto h-12 w-12 rounded-full bg-red-100 flex items-center justify-center">
              <AlertTriangle className="h-6 w-6 text-red-600" />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-navy-950">
                {t("Remove Payment Method?", "क्या आप यह भुगतान विधि हटाना चाहते हैं?")}
              </h4>
              <p className="text-xs text-text-muted leading-relaxed">
                {t(
                  methodToDelete.type === "CARD"
                    ? `Are you sure you want to remove ${methodToDelete.cardNetwork} (•••• ${methodToDelete.last4})?`
                    : `Are you sure you want to remove UPI ID (${methodToDelete.upiId})?`,
                  "क्या आप इस भुगतान विधि को हटाना चाहते हैं?"
                )}
              </p>
              {methodToDelete.isDefault && methods.length > 1 && (
                <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg p-2 font-medium">
                  {t(
                    "Note: This is your default payment method. Another remaining method will become your default.",
                    "नोट: यह आपकी डिफ़ॉल्ट भुगतान विधि है। अन्य बची हुई विधि डिफ़ॉल्ट बन जाएगी।"
                  )}
                </p>
              )}
            </div>

            <div className="flex gap-2.5 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setMethodToDelete(null)}
                className="flex-1 font-semibold rounded-xl"
              >
                {t("Cancel", "रद्द करें")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleConfirmDelete}
                className="flex-1 font-semibold rounded-xl"
              >
                {t("Remove", "हटाएं")}
              </Button>
            </div>
          </div>
        </div>
      )}
      </div>
    </ProtectedCustomerView>
  );
}
