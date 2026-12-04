"use client";

import React, { useState } from "react";
import {
  CreditCard,
  Smartphone,
  Check,
  X,
  ShieldCheck,
  AlertCircle,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useLanguage } from "@/context/LanguageContext";
import type {
  DemoPaymentMethod,
  PaymentMethodType,
  CardNetwork,
  CardType,
} from "@/types";

interface AddPaymentMethodModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdd: (data: Omit<DemoPaymentMethod, "id" | "createdAt">) => void;
  isSubmitting?: boolean;
}

export const AddPaymentMethodModal: React.FC<AddPaymentMethodModalProps> = ({
  isOpen,
  onClose,
  onAdd,
  isSubmitting = false,
}) => {
  const { t } = useLanguage();

  const [activeTab, setActiveTab] = useState<PaymentMethodType>("CARD");

  // Card form state (LAST 4 DIGITS ONLY — STRICT SECURITY RULE)
  const [cardholderName, setCardholderName] = useState("");
  const [cardNetwork, setCardNetwork] = useState<CardNetwork>("Visa");
  const [cardType, setCardType] = useState<CardType>("Debit Card");
  const [last4, setLast4] = useState("");
  const [expiryMonth, setExpiryMonth] = useState("08");
  const [expiryYear, setExpiryYear] = useState("28");
  const [cardIsDefault, setCardIsDefault] = useState(false);

  // UPI form state
  const [upiId, setUpiId] = useState("");
  const [upiProvider, setUpiProvider] = useState("Google Pay");
  const [upiIsDefault, setUpiIsDefault] = useState(false);

  // Validation errors
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (!isOpen) return null;

  // Validate Card fields
  const validateCard = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!cardholderName.trim()) {
      newErrors.cardholderName = t(
        "Cardholder name is required",
        "कार्डधारक का नाम आवश्यक है"
      );
    } else if (cardholderName.trim().length < 2) {
      newErrors.cardholderName = t(
        "Name must be at least 2 characters",
        "नाम कम से कम 2 अक्षरों का होना चाहिए"
      );
    }

    const digits = last4.replace(/\D/g, "");
    if (!digits) {
      newErrors.last4 = t(
        "Last 4 digits are required",
        "अंतिम 4 अंक आवश्यक हैं"
      );
    } else if (digits.length !== 4) {
      newErrors.last4 = t(
        "Please enter exactly 4 digits",
        "कृपया ठीक 4 अंक दर्ज करें"
      );
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // Validate UPI fields
  const validateUpi = (): boolean => {
    const newErrors: Record<string, string> = {};
    const cleanId = upiId.trim();

    if (!cleanId) {
      newErrors.upiId = t(
        "UPI ID is required",
        "UPI आईडी आवश्यक है"
      );
    } else {
      // Standard UPI ID pattern: user@bankhandle (e.g. name@oksbi, 9811122334@paytm)
      const upiRegex = /^[\w.-]{2,100}@[a-zA-Z0-9]{2,40}$/;
      if (!upiRegex.test(cleanId)) {
        newErrors.upiId = t(
          "Invalid UPI ID format. Expected format: username@bank (e.g. mobile@oksbi, name@okhdfcbank)",
          "अमान्य UPI आईडी। सही प्रारूप: username@bank (जैसे: name@oksbi)"
        );
      }
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (activeTab === "CARD") {
      if (!validateCard()) return;
      onAdd({
        type: "CARD",
        cardNetwork,
        cardType,
        cardholderName: cardholderName.trim(),
        last4: last4.replace(/\D/g, "").slice(0, 4),
        expiryMonth,
        expiryYear,
        isDefault: cardIsDefault,
      });
    } else {
      if (!validateUpi()) return;
      onAdd({
        type: "UPI",
        upiId: upiId.trim().toLowerCase(),
        upiProvider,
        isDefault: upiIsDefault,
      });
    }
  };

  const handleQuickUpiSuffix = (suffix: string) => {
    if (!upiId.includes("@")) {
      setUpiId(`${upiId.trim()}${suffix}`);
    } else {
      const prefix = upiId.split("@")[0];
      setUpiId(`${prefix}${suffix}`);
    }
    setErrors((prev) => {
      const next = { ...prev };
      delete next.upiId;
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/50 p-4 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-elevated border border-border overflow-hidden">
        {/* Header */}
        <div className="border-b border-border p-5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-orange-50 text-accent flex items-center justify-center border border-orange-200">
              <CreditCard className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-navy-950">
                {t("Add Demo Payment Method", "डेमो भुगतान विधि जोड़ें")}
              </h3>
              <p className="text-xs text-text-muted">
                {t(
                  "For frontend testing only — no real financial information requested",
                  "केवल फ्रंटएंड टेस्टिंग हेतु — कोई वास्तविक वित्तीय डेटा नहीं मांगा जाता"
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-text-muted hover:text-navy-900 p-1.5 rounded-lg transition"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tab Switcher: Card vs UPI */}
        <div className="grid grid-cols-2 p-3 bg-surface-secondary border-b border-border gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab("CARD");
              setErrors({});
            }}
            className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-bold transition ${
              activeTab === "CARD"
                ? "bg-white text-navy-950 shadow-subtle border border-border"
                : "text-text-secondary hover:text-navy-900"
            }`}
          >
            <CreditCard className="h-4 w-4" />
            <span>{t("Credit / Debit Card", "क्रेडिट / डेबिट कार्ड")}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("UPI");
              setErrors({});
            }}
            className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-bold transition ${
              activeTab === "UPI"
                ? "bg-white text-navy-950 shadow-subtle border border-border"
                : "text-text-secondary hover:text-navy-900"
            }`}
          >
            <Smartphone className="h-4 w-4" />
            <span>{t("UPI ID (VPA)", "UPI आईडी")}</span>
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {activeTab === "CARD" ? (
            /* Card Input Fields */
            <div className="space-y-4">
              {/* Card Network & Type Selectors */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-navy-900 block">
                    {t("Card Network", "कार्ड नेटवर्क")}
                  </label>
                  <select
                    value={cardNetwork}
                    onChange={(e) => setCardNetwork(e.target.value as CardNetwork)}
                    className="w-full rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-navy-900 focus:outline-none focus:border-navy-900"
                  >
                    <option value="Visa">Visa</option>
                    <option value="Mastercard">Mastercard</option>
                    <option value="RuPay">RuPay (Domestic)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-navy-900 block">
                    {t("Card Type", "कार्ड का प्रकार")}
                  </label>
                  <select
                    value={cardType}
                    onChange={(e) => setCardType(e.target.value as CardType)}
                    className="w-full rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-navy-900 focus:outline-none focus:border-navy-900"
                  >
                    <option value="Debit Card">{t("Debit Card", "डेबिट कार्ड")}</option>
                    <option value="Credit Card">{t("Credit Card", "क्रेडिट कार्ड")}</option>
                  </select>
                </div>
              </div>

              {/* Cardholder Name */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-navy-900 block">
                  {t("Cardholder Display Name", "कार्डधारक का नाम")} *
                </label>
                <input
                  type="text"
                  value={cardholderName}
                  onChange={(e) => setCardholderName(e.target.value)}
                  placeholder={t("e.g. Dr. Rajeshwar Saxena", "जैसे: डॉ. राजेश्वर सक्सेना")}
                  className={`w-full rounded-xl border px-3 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none ${
                    errors.cardholderName
                      ? "border-red-500 bg-red-50/30"
                      : "border-border bg-white focus:border-navy-900"
                  }`}
                />
                {errors.cardholderName && (
                  <p className="text-[11px] text-red-600">{errors.cardholderName}</p>
                )}
              </div>

              {/* Last 4 Digits & Expiry (SAFE DEMO INPUT ONLY) */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-navy-900 flex items-center justify-between">
                    <span>{t("Last 4 Digits Only", "केवल अंतिम 4 अंक")} *</span>
                    <span className="text-[10px] text-emerald-700 font-semibold">
                      {t("Safe Demo", "सुरक्षित")}
                    </span>
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-2 text-xs font-mono font-bold text-text-muted select-none">
                      ••••
                    </span>
                    <input
                      type="text"
                      maxLength={4}
                      value={last4}
                      onChange={(e) =>
                        setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))
                      }
                      placeholder="4821"
                      className={`w-full rounded-xl border pl-12 pr-3 py-2 text-xs sm:text-sm font-mono font-bold text-navy-900 tracking-wider focus:outline-none ${
                        errors.last4
                          ? "border-red-500 bg-red-50/30"
                          : "border-border bg-white focus:border-navy-900"
                      }`}
                    />
                  </div>
                  {errors.last4 && (
                    <p className="text-[11px] text-red-600">{errors.last4}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-navy-900 block">
                    {t("Expiry Date (MM/YY)", "वैधता (माह/वर्ष)")}
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={expiryMonth}
                      onChange={(e) => setExpiryMonth(e.target.value)}
                      className="rounded-xl border border-border bg-white px-2 py-2 text-xs font-mono font-bold text-navy-900 focus:outline-none focus:border-navy-900"
                    >
                      {Array.from({ length: 12 }, (_, i) => {
                        const m = (i + 1).toString().padStart(2, "0");
                        return (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        );
                      })}
                    </select>

                    <select
                      value={expiryYear}
                      onChange={(e) => setExpiryYear(e.target.value)}
                      className="rounded-xl border border-border bg-white px-2 py-2 text-xs font-mono font-bold text-navy-900 focus:outline-none focus:border-navy-900"
                    >
                      {Array.from({ length: 10 }, (_, i) => {
                        const y = (26 + i).toString();
                        return (
                          <option key={y} value={y}>
                            20{y}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>
              </div>

              {/* Set as default checkbox */}
              <div className="pt-1">
                <label className="flex items-center gap-2.5 cursor-pointer text-xs font-semibold text-navy-900 select-none">
                  <input
                    type="checkbox"
                    checked={cardIsDefault}
                    onChange={(e) => setCardIsDefault(e.target.checked)}
                    className="h-4 w-4 rounded border-border text-navy-900 focus:ring-0"
                  />
                  <span>
                    {t(
                      "Set as default payment method for future bookings",
                      "इसे भावी बुकिंग हेतु डिफ़ॉल्ट भुगतान विधि बनाएं"
                    )}
                  </span>
                </label>
              </div>

              {/* Strict Security Callout */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-[11px] text-emerald-900 space-y-1">
                <div className="flex items-center gap-1.5 font-bold">
                  <Lock className="h-3.5 w-3.5 text-emerald-700" />
                  <span>{t("Security Protocol (Strict Demo Guard)", "सुरक्षा गारंटी")}</span>
                </div>
                <p className="leading-relaxed">
                  {t(
                    "KaamConnect never asks for your 16-digit card number, CVV/CVC, ATM PIN, or banking passwords. Only the last 4 digits are recorded for demo identification.",
                    "KaamConnect कभी भी आपका 16-अंकीय कार्ड नंबर, सीवीवी (CVV), एटीएम पिन या बैंकिंग पासवर्ड नहीं मांगता। केवल अंतिम 4 अंक ही सहेजे जाते हैं।"
                  )}
                </p>
              </div>
            </div>
          ) : (
            /* UPI Input Fields */
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-navy-900 block">
                  {t("UPI ID / Virtual Payment Address", "UPI आईडी / वर्चुअल पेमेंट एड्रेस")} *
                </label>
                <input
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="e.g. 9811122334@oksbi or name@okhdfcbank"
                  className={`w-full rounded-xl border px-3 py-2 text-xs sm:text-sm font-mono text-navy-900 focus:outline-none ${
                    errors.upiId
                      ? "border-red-500 bg-red-50/30"
                      : "border-border bg-white focus:border-navy-900"
                  }`}
                />
                {errors.upiId && (
                  <p className="text-[11px] text-red-600">{errors.upiId}</p>
                )}

                {/* Quick handle pills */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                  <span className="text-[10px] text-text-muted font-bold">
                    {t("Popular Handles", "लोकप्रिय हैंडल")}:
                  </span>
                  {["@oksbi", "@okhdfcbank", "@paytm", "@ybl", "@upi"].map(
                    (handle) => (
                      <button
                        key={handle}
                        type="button"
                        onClick={() => handleQuickUpiSuffix(handle)}
                        className="rounded-lg px-2 py-0.5 text-[10px] font-mono font-bold bg-surface-secondary border border-border text-navy-800 hover:bg-slate-200 transition"
                      >
                        {handle}
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* UPI Provider Label */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-navy-900 block">
                  {t("Associated App / Bank (Optional)", "संबंधित ऐप या बैंक")}
                </label>
                <select
                  value={upiProvider}
                  onChange={(e) => setUpiProvider(e.target.value)}
                  className="w-full rounded-xl border border-border bg-white px-3 py-2 text-xs font-semibold text-navy-900 focus:outline-none focus:border-navy-900"
                >
                  <option value="Google Pay">Google Pay</option>
                  <option value="PhonePe">PhonePe</option>
                  <option value="Paytm UPI">Paytm</option>
                  <option value="BHIM UPI">BHIM UPI</option>
                  <option value="SBI YONO">State Bank of India</option>
                  <option value="HDFC Bank">HDFC Bank</option>
                </select>
              </div>

              {/* Set as default checkbox */}
              <div className="pt-1">
                <label className="flex items-center gap-2.5 cursor-pointer text-xs font-semibold text-navy-900 select-none">
                  <input
                    type="checkbox"
                    checked={upiIsDefault}
                    onChange={(e) => setUpiIsDefault(e.target.checked)}
                    className="h-4 w-4 rounded border-border text-navy-900 focus:ring-0"
                  />
                  <span>
                    {t(
                      "Set as default payment method for future bookings",
                      "इसे भावी बुकिंग हेतु डिफ़ॉल्ट भुगतान विधि बनाएं"
                    )}
                  </span>
                </label>
              </div>

              {/* Security Callout for UPI */}
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-[11px] text-indigo-900 space-y-1">
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldCheck className="h-3.5 w-3.5 text-indigo-700" />
                  <span>{t("UPI Security Notice", "UPI सुरक्षा सूचना")}</span>
                </div>
                <p className="leading-relaxed">
                  {t(
                    "You will only authorize payments on your trusted UPI application using your secret 4 or 6 digit UPI PIN. KaamConnect never requests or stores UPI PINs.",
                    "आप केवल अपने विश्वसनीय UPI ऐप पर 4 या 6 अंकों के गुप्त UPI पिन के साथ भुगतान स्वीकृत करेंगे। KaamConnect कभी भी UPI पिन नहीं मांगता।"
                  )}
                </p>
              </div>
            </div>
          )}

          {/* Form Actions */}
          <div className="flex items-center gap-2.5 pt-3 border-t border-border">
            <Button
              type="submit"
              variant="default"
              size="sm"
              isLoading={isSubmitting}
              className="flex-1 font-bold rounded-xl gap-1.5"
            >
              <Check className="h-4 w-4" />
              <span>{t("Save Payment Method", "भुगतान विधि सहेजें")}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={isSubmitting}
              className="font-semibold rounded-xl"
            >
              {t("Cancel", "रद्द करें")}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
