"use client";

import React from "react";
import {
  CreditCard,
  Smartphone,
  Check,
  Star,
  Trash2,
  ShieldCheck,
  Calendar,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useLanguage } from "@/context/LanguageContext";
import type { DemoPaymentMethod } from "@/types";

interface PaymentMethodCardProps {
  method: DemoPaymentMethod;
  onDelete?: (method: DemoPaymentMethod) => void;
  onSetDefault?: (method: DemoPaymentMethod) => void;
}

export const PaymentMethodCard: React.FC<PaymentMethodCardProps> = ({
  method,
  onDelete,
  onSetDefault,
}) => {
  const { t } = useLanguage();

  const getNetworkBadge = (network?: string) => {
    switch (network) {
      case "Visa":
        return (
          <span className="font-black italic text-blue-800 tracking-wider text-sm px-2 py-0.5 rounded bg-blue-50 border border-blue-200">
            VISA
          </span>
        );
      case "Mastercard":
        return (
          <span className="font-black text-amber-700 tracking-wider text-xs px-2 py-0.5 rounded bg-amber-50 border border-amber-200">
            mastercard
          </span>
        );
      case "RuPay":
        return (
          <span className="font-black text-emerald-800 tracking-wider text-xs px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200">
            RuPay ▶
          </span>
        );
      default:
        return (
          <span className="font-bold text-slate-700 text-xs px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
            CARD
          </span>
        );
    }
  };

  return (
    <div
      className={`rounded-2xl border bg-white p-5 transition-all shadow-card ${
        method.isDefault
          ? "border-navy-900 ring-1 ring-navy-900"
          : "border-border hover:border-slate-300"
      }`}
    >
      {/* Header: Type icon, Network / Provider, and Default Badge */}
      <div className="flex items-center justify-between gap-2 border-b border-border pb-3 mb-3.5">
        <div className="flex items-center gap-2">
          {method.type === "CARD" ? (
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center border border-blue-200">
                <CreditCard className="h-4 w-4" />
              </div>
              <div>
                <span className="text-xs font-bold text-navy-950 block">
                  {method.cardType || t("Card", "कार्ड")}
                </span>
                <span className="text-[10px] text-text-muted">
                  {method.cardNetwork}
                </span>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center border border-indigo-200">
                <Smartphone className="h-4 w-4" />
              </div>
              <div>
                <span className="text-xs font-bold text-navy-950 block">
                  UPI VPA
                </span>
                <span className="text-[10px] text-text-muted">
                  {method.upiProvider || "BHIM UPI"}
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          {method.type === "CARD" && getNetworkBadge(method.cardNetwork)}

          {method.isDefault && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Check className="h-3 w-3 stroke-[2.5]" />
              <span>{t("Default", "डिफ़ॉल्ट")}</span>
            </span>
          )}
        </div>
      </div>

      {/* Body: Card or UPI Display */}
      {method.type === "CARD" ? (
        <div className="space-y-3">
          <div className="rounded-xl bg-slate-900 text-white p-4 shadow-subtle space-y-3 relative overflow-hidden">
            <div className="flex items-center justify-between">
              <div className="h-4 w-6 rounded bg-amber-400/80" />
              <span className="text-[10px] font-mono tracking-widest text-slate-300">
                {method.cardType?.toUpperCase() || "DEBIT"}
              </span>
            </div>

            <div className="font-mono text-base tracking-widest font-semibold flex items-center gap-2 text-slate-100">
              <span>••••</span>
              <span>••••</span>
              <span>••••</span>
              <span className="text-white font-bold">{method.last4 || "0000"}</span>
            </div>

            <div className="flex items-end justify-between pt-1 text-xs">
              <div className="space-y-0.5 max-w-[170px] truncate">
                <span className="text-[9px] uppercase tracking-wider text-slate-400 block">
                  {t("Cardholder", "कार्डधारक")}
                </span>
                <span className="font-bold text-slate-200 truncate block text-xs">
                  {method.cardholderName || "Valued Customer"}
                </span>
              </div>
              <div className="text-right space-y-0.5">
                <span className="text-[9px] uppercase tracking-wider text-slate-400 block">
                  {t("Expires", "वैधता")}
                </span>
                <span className="font-mono font-bold text-slate-200 text-xs">
                  {method.expiryMonth}/{method.expiryYear}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="rounded-xl bg-surface-secondary p-3.5 border border-border/80 space-y-1.5">
            <span className="text-[10px] uppercase font-bold tracking-wider text-text-muted block">
              {t("Registered Virtual Payment Address", "पंजीकृत वर्चुअल पेमेंट एड्रेस")}
            </span>
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-indigo-600 shrink-0" />
              <span className="font-mono text-sm font-bold text-navy-950 truncate">
                {method.upiId}
              </span>
            </div>
            <p className="text-[11px] text-text-muted">
              {t(
                "Instant approval via your connected UPI application during payment authorization.",
                "भुगतान के समय आपके संबंधित UPI ऐप पर त्वरित स्वीकृति।"
              )}
            </p>
          </div>
        </div>
      )}

      {/* Footer: Demo Disclaimer & Actions */}
      <div className="flex items-center justify-between gap-2 pt-3.5 mt-3 border-t border-border">
        <div className="flex items-center gap-1 text-[11px] text-text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          <span>{t("Demo Record", "डेमो रिकॉर्ड")}</span>
        </div>

        <div className="flex items-center gap-1.5">
          {!method.isDefault && onSetDefault && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onSetDefault(method)}
              className="h-8 px-2.5 text-xs font-semibold rounded-lg gap-1"
            >
              <Star className="h-3 w-3" />
              <span>{t("Set Default", "डिफ़ॉल्ट बनाएं")}</span>
            </Button>
          )}

          {onDelete && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onDelete(method)}
              className="h-8 px-2.5 text-xs font-semibold rounded-lg text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200 gap-1"
            >
              <Trash2 className="h-3 w-3" />
              <span>{t("Remove", "हटाएं")}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};
