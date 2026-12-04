"use client";

import React from "react";
import {
  Home,
  Briefcase,
  MapPin,
  Check,
  Star,
  Pencil,
  Trash2,
  Phone,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useLanguage } from "@/context/LanguageContext";
import type { CustomerAddress, AddressLabel } from "@/types";

interface AddressCardProps {
  address: CustomerAddress;
  onEdit?: (address: CustomerAddress) => void;
  onDelete?: (address: CustomerAddress) => void;
  onSetDefault?: (address: CustomerAddress) => void;
  // Selection mode (e.g. for booking wizard)
  isSelectable?: boolean;
  isSelected?: boolean;
  onSelect?: (address: CustomerAddress) => void;
}

export const AddressCard: React.FC<AddressCardProps> = ({
  address,
  onEdit,
  onDelete,
  onSetDefault,
  isSelectable = false,
  isSelected = false,
  onSelect,
}) => {
  const { t } = useLanguage();

  const getLabelIcon = (label: AddressLabel) => {
    switch (label) {
      case "Home":
        return <Home className="h-3.5 w-3.5" />;
      case "Work":
        return <Briefcase className="h-3.5 w-3.5" />;
      case "Other":
      default:
        return <MapPin className="h-3.5 w-3.5" />;
    }
  };

  const getLabelColor = (label: AddressLabel) => {
    switch (label) {
      case "Home":
        return "bg-blue-50 text-blue-700 border-blue-200";
      case "Work":
        return "bg-purple-50 text-purple-700 border-purple-200";
      case "Other":
      default:
        return "bg-slate-50 text-slate-700 border-slate-200";
    }
  };

  const formatPhone = (phone: string) => {
    const digits = phone.replace(/\D/g, "");
    if (digits.length === 10) {
      return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
    }
    return phone;
  };

  return (
    <div
      onClick={isSelectable && onSelect ? () => onSelect(address) : undefined}
      className={`rounded-2xl border bg-white p-5 transition-all ${
        isSelectable ? "cursor-pointer" : ""
      } ${
        isSelected
          ? "border-navy-900 ring-2 ring-navy-900 shadow-elevated"
          : "border-border shadow-card hover:border-slate-300"
      }`}
    >
      {/* Header: Label, Default Badge, and Radio indicator if selectable */}
      <div className="flex items-center justify-between gap-2 border-b border-border pb-3 mb-3.5">
        <div className="flex items-center gap-2">
          {/* Label Badge */}
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${getLabelColor(
              address.label
            )}`}
          >
            {getLabelIcon(address.label)}
            <span>
              {address.label === "Home"
                ? t("Home", "घर")
                : address.label === "Work"
                ? t("Work", "कार्यस्थल")
                : t("Other", "अन्य")}
            </span>
          </span>

          {/* Default Badge */}
          {address.isDefault && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Check className="h-3 w-3 stroke-[2.5]" />
              <span>{t("Default", "डिफ़ॉल्ट")}</span>
            </span>
          )}
        </div>

        {/* Radio Indicator (Selectable Mode) */}
        {isSelectable && (
          <div
            className={`h-5 w-5 rounded-full border flex items-center justify-center transition ${
              isSelected
                ? "border-navy-900 bg-navy-900 text-white"
                : "border-slate-300 bg-white"
            }`}
          >
            {isSelected && <div className="h-2 w-2 rounded-full bg-white" />}
          </div>
        )}
      </div>

      {/* Recipient Details */}
      <div className="space-y-1 mb-2.5">
        <div className="flex items-center gap-2">
          <User className="h-3.5 w-3.5 text-text-muted shrink-0" />
          <span className="text-sm font-bold text-navy-950">
            {address.recipientName}
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs text-text-muted">
          <Phone className="h-3.5 w-3.5 text-text-muted shrink-0" />
          <span>{formatPhone(address.recipientPhone)}</span>
        </div>
      </div>

      {/* Address Details */}
      <div className="space-y-1 text-xs text-text-secondary leading-relaxed bg-surface-secondary/60 rounded-xl p-3 border border-border/60">
        <p className="font-semibold text-text-primary">
          {address.houseNo}, {address.street}
        </p>
        <p>
          {address.area}
          {address.landmark && (
            <span className="text-text-muted">
              {" "}
              • {t("Landmark", "लैंडमार्क")}: {address.landmark}
            </span>
          )}
        </p>
        <p className="font-medium text-navy-900">
          {address.city}, {address.state} —{" "}
          <span className="font-mono font-bold">{address.pincode}</span>
        </p>
      </div>

      {/* Card Actions (Management Mode) */}
      {!isSelectable && (
        <div className="flex items-center justify-between gap-2 pt-3.5 mt-3 border-t border-border">
          <div>
            {!address.isDefault && onSetDefault && (
              <button
                type="button"
                onClick={() => onSetDefault(address)}
                className="text-xs font-semibold text-text-muted hover:text-navy-900 transition flex items-center gap-1"
              >
                <Star className="h-3.5 w-3.5" />
                <span>{t("Set as Default", "डिफ़ॉल्ट बनाएं")}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {onEdit && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onEdit(address)}
                className="h-8 px-2.5 text-xs font-semibold rounded-lg gap-1"
              >
                <Pencil className="h-3 w-3" />
                <span>{t("Edit", "संपादित करें")}</span>
              </Button>
            )}
            {onDelete && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onDelete(address)}
                className="h-8 px-2.5 text-xs font-semibold rounded-lg text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200 gap-1"
              >
                <Trash2 className="h-3 w-3" />
                <span>{t("Delete", "हटाएं")}</span>
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
