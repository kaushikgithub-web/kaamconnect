"use client";

import React, { useState, useEffect } from "react";
import {
  Home,
  Briefcase,
  MapPin,
  Check,
  X,
  AlertCircle,
  User,
  Phone,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useLanguage } from "@/context/LanguageContext";
import { LUCKNOW_LOCALITIES } from "@/lib/constants";
import { isDuplicateAddress } from "@/lib/storage";
import type { CustomerAddress, AddressLabel } from "@/types";

interface AddressFormProps {
  initialData?: CustomerAddress | null;
  onSubmit: (data: Omit<CustomerAddress, "id"> & { id?: string }) => void;
  onCancel: () => void;
  isSubmitting?: boolean;
  title?: string;
}

export const AddressForm: React.FC<AddressFormProps> = ({
  initialData,
  onSubmit,
  onCancel,
  isSubmitting = false,
  title,
}) => {
  const { t } = useLanguage();

  const [label, setLabel] = useState<AddressLabel>(
    initialData?.label || "Home"
  );
  const [recipientName, setRecipientName] = useState(
    initialData?.recipientName || ""
  );
  const [recipientPhone, setRecipientPhone] = useState(
    initialData?.recipientPhone || ""
  );
  const [houseNo, setHouseNo] = useState(initialData?.houseNo || "");
  const [street, setStreet] = useState(initialData?.street || "");
  const [area, setArea] = useState(
    initialData?.area || LUCKNOW_LOCALITIES[0]?.name || "Gomti Nagar"
  );
  const [landmark, setLandmark] = useState(initialData?.landmark || "");
  const [city, setCity] = useState(initialData?.city || "Lucknow");
  const [stateName, setStateName] = useState(
    initialData?.state || "Uttar Pradesh"
  );
  const [pincode, setPincode] = useState(
    initialData?.pincode || LUCKNOW_LOCALITIES[0]?.pin || "226010"
  );
  const [isDefault, setIsDefault] = useState(
    initialData ? initialData.isDefault : false
  );

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  // Validation functions
  const validateField = (name: string, value: string): string => {
    switch (name) {
      case "recipientName":
        if (!value.trim()) return t("Recipient name is required", "प्राप्तकर्ता का नाम आवश्यक है");
        if (value.trim().length < 2)
          return t("Name must be at least 2 characters", "नाम कम से कम 2 अक्षरों का होना चाहिए");
        return "";
      case "recipientPhone": {
        const digits = value.replace(/\D/g, "");
        if (!digits) return t("Mobile number is required", "मोबाइल नंबर आवश्यक है");
        if (digits.length !== 10)
          return t("Mobile number must be exactly 10 digits", "मोबाइल नंबर 10 अंकों का होना चाहिए");
        if (!/^[6-9]/.test(digits))
          return t("Must start with 6, 7, 8 or 9", "मोबाइल नंबर 6, 7, 8 या 9 से शुरू होना चाहिए");
        return "";
      }
      case "houseNo":
        if (!value.trim())
          return t("House / Flat number is required", "मकान / फ्लैट नंबर आवश्यक है");
        return "";
      case "street":
        if (!value.trim())
          return t("Street / Road name is required", "सड़क / मार्ग का नाम आवश्यक है");
        return "";
      case "area":
        if (!value.trim())
          return t("Locality / Area is required", "इलाका / क्षेत्र आवश्यक है");
        return "";
      case "city":
        if (!value.trim()) return t("City is required", "शहर का नाम आवश्यक है");
        return "";
      case "state":
        if (!value.trim()) return t("State is required", "राज्य का नाम आवश्यक है");
        return "";
      case "pincode": {
        const pin = value.trim();
        if (!pin) return t("PIN code is required", "पिन कोड आवश्यक है");
        if (!/^\d{6}$/.test(pin))
          return t("PIN code must be exactly 6 digits", "पिन कोड 6 अंकों का होना चाहिए");
        return "";
      }
      default:
        return "";
    }
  };

  const handleBlur = (field: string, val: string) => {
    const error = validateField(field, val);
    setErrors((prev) => {
      const next = { ...prev };
      if (error) {
        next[field] = error;
      } else {
        delete next[field];
      }
      return next;
    });
  };

  const validateAll = (): boolean => {
    const newErrors: Record<string, string> = {};

    const nErr = validateField("recipientName", recipientName);
    if (nErr) newErrors.recipientName = nErr;

    const pErr = validateField("recipientPhone", recipientPhone);
    if (pErr) newErrors.recipientPhone = pErr;

    const hErr = validateField("houseNo", houseNo);
    if (hErr) newErrors.houseNo = hErr;

    const sErr = validateField("street", street);
    if (sErr) newErrors.street = sErr;

    const aErr = validateField("area", area);
    if (aErr) newErrors.area = aErr;

    const cErr = validateField("city", city);
    if (cErr) newErrors.city = cErr;

    const stErr = validateField("state", stateName);
    if (stErr) newErrors.state = stErr;

    const pinErr = validateField("pincode", pincode);
    if (pinErr) newErrors.pincode = pinErr;

    setErrors(newErrors);

    // Duplicate check
    const isDup = isDuplicateAddress(
      { houseNo, street, pincode },
      initialData?.id
    );
    if (isDup) {
      setDuplicateWarning(
        t(
          "An address with the same house number, street, and PIN code already exists in your saved addresses.",
          "समान मकान नंबर, सड़क और पिन कोड वाला एक पता आपके सुरक्षित पतों में पहले से मौजूद है।"
        )
      );
    } else {
      setDuplicateWarning(null);
    }

    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateAll()) return;

    onSubmit({
      id: initialData?.id,
      label,
      recipientName: recipientName.trim(),
      recipientPhone: recipientPhone.replace(/\D/g, ""),
      houseNo: houseNo.trim(),
      street: street.trim(),
      area: area.trim(),
      landmark: landmark.trim() || undefined,
      city: city.trim(),
      state: stateName.trim(),
      pincode: pincode.trim(),
      isDefault,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-border bg-white p-6 shadow-card space-y-5"
    >
      <div className="border-b border-border pb-3 flex items-center justify-between">
        <div>
          <h3 className="text-base font-bold text-navy-950">
            {title ||
              (initialData
                ? t("Edit Address", "पता संपादित करें")
                : t("Add New Address", "नया पता जोड़ें"))}
          </h3>
          <p className="text-xs text-text-muted">
            {t(
              "Ensure accurate address details for timely service delivery",
              "सटीक सेवा हेतु कृपया पूर्ण व सही पता दर्ज करें"
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="text-text-muted hover:text-navy-900 p-1 rounded-lg"
          aria-label="Close"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Duplicate warning */}
      {duplicateWarning && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
          <p>{duplicateWarning}</p>
        </div>
      )}

      {/* 1. Address Label (Home, Work, Other) */}
      <div className="space-y-1.5">
        <label className="text-xs font-bold text-navy-900 block">
          {t("Address Label", "पते का प्रकार")} *
        </label>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: "Home", labelEn: "Home", labelHi: "घर", icon: Home },
              { id: "Work", labelEn: "Work", labelHi: "कार्यस्थल", icon: Briefcase },
              { id: "Other", labelEn: "Other", labelHi: "अन्य", icon: MapPin },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const isSelected = label === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setLabel(item.id)}
                className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-bold transition ${
                  isSelected
                    ? "border-navy-900 bg-navy-900 text-white shadow-xs"
                    : "border-border bg-surface-secondary text-text-secondary hover:bg-slate-100"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t(item.labelEn, item.labelHi)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Recipient Name & Phone */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-navy-900 block">
            {t("Recipient Name", "प्राप्तकर्ता का नाम")} *
          </label>
          <div className="relative">
            <div className="absolute left-3 top-2.5 text-text-muted pointer-events-none">
              <User className="h-4 w-4" />
            </div>
            <input
              type="text"
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
              onBlur={(e) => handleBlur("recipientName", e.target.value)}
              placeholder={t("e.g. Dr. Rajeshwar Saxena", "जैसे: डॉ. राजेश्वर सक्सेना")}
              className={`w-full rounded-xl border pl-9 pr-3 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none ${
                errors.recipientName
                  ? "border-red-500 bg-red-50/30"
                  : "border-border bg-white focus:border-navy-900"
              }`}
            />
          </div>
          {errors.recipientName && (
            <p className="text-[11px] text-red-600">{errors.recipientName}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-navy-900 block">
            {t("Mobile Number", "मोबाइल नंबर")} *
          </label>
          <div className="relative">
            <div className="absolute left-3 top-2.5 text-text-muted pointer-events-none">
              <Phone className="h-4 w-4" />
            </div>
            <span className="absolute left-9 top-2.5 text-xs font-bold text-text-muted pointer-events-none select-none">
              +91
            </span>
            <input
              type="tel"
              maxLength={10}
              value={recipientPhone}
              onChange={(e) =>
                setRecipientPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
              }
              onBlur={(e) => handleBlur("recipientPhone", e.target.value)}
              placeholder="9876543210"
              className={`w-full rounded-xl border pl-16 pr-3 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none ${
                errors.recipientPhone
                  ? "border-red-500 bg-red-50/30"
                  : "border-border bg-white focus:border-navy-900"
              }`}
            />
          </div>
          {errors.recipientPhone && (
            <p className="text-[11px] text-red-600">{errors.recipientPhone}</p>
          )}
        </div>
      </div>

      {/* 3. House / Flat & Street */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-navy-900 block">
            {t("House / Flat / Building", "मकान / फ्लैट नंबर व भवन")} *
          </label>
          <input
            type="text"
            value={houseNo}
            onChange={(e) => setHouseNo(e.target.value)}
            onBlur={(e) => handleBlur("houseNo", e.target.value)}
            placeholder={t("e.g. Flat 402, Royal Palms", "जैसे: फ्लैट 402, रॉयल पाम्स")}
            className={`w-full rounded-xl border px-3 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none ${
              errors.houseNo
                ? "border-red-500 bg-red-50/30"
                : "border-border bg-white focus:border-navy-900"
            }`}
          />
          {errors.houseNo && (
            <p className="text-[11px] text-red-600">{errors.houseNo}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-navy-900 block">
            {t("Street / Road", "सड़क / मार्ग")} *
          </label>
          <input
            type="text"
            value={street}
            onChange={(e) => setStreet(e.target.value)}
            onBlur={(e) => handleBlur("street", e.target.value)}
            placeholder={t("e.g. Vipul Khand 2", "जैसे: विपुल खंड 2")}
            className={`w-full rounded-xl border px-3 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none ${
              errors.street
                ? "border-red-500 bg-red-50/30"
                : "border-border bg-white focus:border-navy-900"
            }`}
          />
          {errors.street && (
            <p className="text-[11px] text-red-600">{errors.street}</p>
          )}
        </div>
      </div>

      {/* 4. Locality / Area with Lucknow chips */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold text-navy-900">
            {t("Locality / Area", "इलाका / क्षेत्र")} *
          </label>
          <span className="text-[11px] text-text-muted">
            {t("Lucknow Localities", "लखनऊ क्षेत्र")}
          </span>
        </div>
        <input
          type="text"
          value={area}
          onChange={(e) => setArea(e.target.value)}
          onBlur={(e) => handleBlur("area", e.target.value)}
          placeholder={t("e.g. Gomti Nagar, Indira Nagar, Aliganj", "जैसे: गोमती नगर")}
          className={`w-full rounded-xl border px-3 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none ${
            errors.area
              ? "border-red-500 bg-red-50/30"
              : "border-border bg-white focus:border-navy-900"
          }`}
        />
        {errors.area && (
          <p className="text-[11px] text-red-600">{errors.area}</p>
        )}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {LUCKNOW_LOCALITIES.slice(0, 6).map((loc) => (
            <button
              key={loc.pin}
              type="button"
              onClick={() => {
                setArea(loc.name);
                setPincode(loc.pin);
                setErrors((prev) => {
                  const next = { ...prev };
                  delete next.area;
                  delete next.pincode;
                  return next;
                });
              }}
              className={`rounded-lg px-2 py-1 text-[11px] border transition ${
                area === loc.name
                  ? "bg-navy-900 text-white font-semibold border-navy-900"
                  : "bg-surface-secondary text-text-secondary hover:bg-slate-200 border-border"
              }`}
            >
              {loc.name} ({loc.pin})
            </button>
          ))}
        </div>
      </div>

      {/* 5. Landmark & PIN Code */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="space-y-1.5 sm:col-span-2">
          <label className="text-xs font-bold text-navy-900 block">
            {t("Nearby Landmark", "नजदीकी लैंडमार्क")}{" "}
            <span className="text-text-muted font-normal">
              ({t("Optional", "वैकल्पिक")})
            </span>
          </label>
          <input
            type="text"
            value={landmark}
            onChange={(e) => setLandmark(e.target.value)}
            placeholder={t("e.g. Opposite City Mall / Near CMS School", "जैसे: सिटी मॉल के पास")}
            className="w-full rounded-xl border border-border bg-white px-3 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none focus:border-navy-900"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-navy-900 block">
            {t("PIN Code", "पिन कोड")} *
          </label>
          <input
            type="text"
            maxLength={6}
            value={pincode}
            onChange={(e) =>
              setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))
            }
            onBlur={(e) => handleBlur("pincode", e.target.value)}
            placeholder="226010"
            className={`w-full rounded-xl border px-3 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none ${
              errors.pincode
                ? "border-red-500 bg-red-50/30"
                : "border-border bg-white focus:border-navy-900"
            }`}
          />
          {errors.pincode && (
            <p className="text-[11px] text-red-600">{errors.pincode}</p>
          )}
        </div>
      </div>

      {/* 6. City & State (Editable) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-navy-900 block">
            {t("City", "शहर")} *
          </label>
          <input
            type="text"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            onBlur={(e) => handleBlur("city", e.target.value)}
            placeholder="Lucknow"
            className={`w-full rounded-xl border px-3 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none ${
              errors.city
                ? "border-red-500 bg-red-50/30"
                : "border-border bg-white focus:border-navy-900"
            }`}
          />
          {errors.city && (
            <p className="text-[11px] text-red-600">{errors.city}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-navy-900 block">
            {t("State", "राज्य")} *
          </label>
          <input
            type="text"
            value={stateName}
            onChange={(e) => setStateName(e.target.value)}
            onBlur={(e) => handleBlur("state", e.target.value)}
            placeholder="Uttar Pradesh"
            className={`w-full rounded-xl border px-3 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none ${
              errors.state
                ? "border-red-500 bg-red-50/30"
                : "border-border bg-white focus:border-navy-900"
            }`}
          />
          {errors.state && (
            <p className="text-[11px] text-red-600">{errors.state}</p>
          )}
        </div>
      </div>

      {/* 7. Set as Default Checkbox */}
      <div className="pt-2">
        <label className="flex items-center gap-2.5 cursor-pointer text-xs font-semibold text-navy-900 select-none">
          <input
            type="checkbox"
            checked={isDefault}
            onChange={(e) => setIsDefault(e.target.checked)}
            className="h-4 w-4 rounded border-border text-navy-900 focus:ring-0"
          />
          <span>{t("Set as default delivery address", "इसे डिफ़ॉल्ट सेवा पता बनाएं")}</span>
        </label>
      </div>

      {/* Actions */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-3 border-t border-border">
        <Button
          type="submit"
          variant="default"
          size="sm"
          isLoading={isSubmitting}
          className="font-bold rounded-xl gap-1.5"
        >
          <Check className="h-4 w-4" />
          <span>
            {initialData
              ? t("Update Address", "पता अपडेट करें")
              : t("Save Address", "पता सहेजें")}
          </span>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCancel}
          disabled={isSubmitting}
          className="font-semibold rounded-xl gap-1.5"
        >
          <X className="h-4 w-4" />
          <span>{t("Cancel", "रद्द करें")}</span>
        </Button>
      </div>
    </form>
  );
};
