"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import {
  User,
  Phone,
  Mail,
  MapPin,
  CreditCard,
  Globe,
  CalendarCheck2,
  HelpCircle,
  LogOut,
  Camera,
  Trash2,
  Pencil,
  X,
  Check,
  AlertCircle,
  ChevronRight,
  Shield,
  Loader2,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  getDemoProfile,
  saveDemoProfile,
  getDemoAvatar,
  saveDemoAvatar,
} from "@/lib/storage";
import { formatDate } from "@/lib/utils";
import { ProtectedCustomerView } from "@/components/customer/ProtectedCustomerView";
import { useAuth } from "@/context/AuthContext";
import type { CustomerProfile } from "@/types";

// ------------------------------------------------------------------
// Validation helpers
// ------------------------------------------------------------------

function validateFullName(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "Full name is required.";
  if (trimmed.length < 2) return "Name must be at least 2 characters.";
  if (trimmed.length > 80) return "Name must be at most 80 characters.";
  return null;
}

function validateEmail(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null; // email is optional
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(trimmed)) return "Please enter a valid email address.";
  return null;
}

function validatePhone(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "Mobile number is required.";
  if (digits.length !== 10) return "Enter a valid 10-digit Indian mobile number.";
  if (!/^[6-9]/.test(digits)) return "Indian mobile numbers start with 6, 7, 8 or 9.";
  return null;
}

function formatPhoneDisplay(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return raw;
}

// ------------------------------------------------------------------
// Component
// ------------------------------------------------------------------

export default function CustomerProfilePage() {
  const { t, language, setLanguage, toggleLanguage } = useLanguage();
  const { logout } = useAuth();

  // ------ Profile state ------
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // ------ Edit mode ------
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editLanguage, setEditLanguage] = useState<"en" | "hi">("en");

  // ------ Validation errors ------
  const [errors, setErrors] = useState<Record<string, string | null>>({});

  // ------ Save state ------
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // ------ Discard confirmation ------
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  // ------ Avatar ------
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Load profile on mount
  useEffect(() => {
    const p = getDemoProfile();
    const avatar = getDemoAvatar();
    setProfile(p);
    setAvatarUrl(avatar);
    setEditName(p.fullName);
    setEditEmail(p.email || "");
    setEditPhone(p.phone);
    setEditLanguage(p.preferredLanguage);
    setIsLoading(false);
  }, []);

  // Check if there are unsaved changes
  const hasChanges = useCallback(() => {
    if (!profile) return false;
    return (
      editName.trim() !== profile.fullName ||
      editEmail.trim() !== (profile.email || "") ||
      editPhone.replace(/\D/g, "") !== profile.phone.replace(/\D/g, "") ||
      editLanguage !== profile.preferredLanguage
    );
  }, [profile, editName, editEmail, editPhone, editLanguage]);

  // Enter edit mode
  const startEditing = () => {
    if (!profile) return;
    setEditName(profile.fullName);
    setEditEmail(profile.email || "");
    setEditPhone(profile.phone);
    setEditLanguage(profile.preferredLanguage);
    setErrors({});
    setSaveMessage(null);
    setIsEditing(true);
  };

  // Cancel editing
  const handleCancel = () => {
    if (hasChanges()) {
      setShowDiscardConfirm(true);
    } else {
      exitEditing();
    }
  };

  const exitEditing = () => {
    if (!profile) return;
    setEditName(profile.fullName);
    setEditEmail(profile.email || "");
    setEditPhone(profile.phone);
    setEditLanguage(profile.preferredLanguage);
    setErrors({});
    setIsEditing(false);
    setShowDiscardConfirm(false);
  };

  // Validate all fields
  const validateAll = (): boolean => {
    const nameErr = validateFullName(editName);
    const emailErr = validateEmail(editEmail);
    const phoneErr = validatePhone(editPhone);
    const newErrors = {
      fullName: nameErr,
      email: emailErr,
      phone: phoneErr,
    };
    setErrors(newErrors);
    return !nameErr && !emailErr && !phoneErr;
  };

  // Save profile
  const handleSave = () => {
    if (!validateAll()) return;
    setIsSaving(true);
    setSaveMessage(null);

    // Simulate a small save delay for realism
    setTimeout(() => {
      try {
        const phoneDigits = editPhone.replace(/\D/g, "");
        const updated = saveDemoProfile({
          fullName: editName.trim(),
          email: editEmail.trim() || undefined,
          phone: phoneDigits,
          preferredLanguage: editLanguage,
        });
        setProfile(updated);

        // Also sync language preference with the app context
        if (editLanguage !== language) {
          setLanguage(editLanguage);
        }

        setIsEditing(false);
        setIsSaving(false);
        setSaveMessage({
          type: "success",
          text: t("Profile updated successfully.", "प्रोफाइल सफलतापूर्वक अपडेट हुई।"),
        });
        setTimeout(() => setSaveMessage(null), 4000);
      } catch {
        setIsSaving(false);
        setSaveMessage({
          type: "error",
          text: t(
            "Could not save changes. Please try again.",
            "परिवर्तन सहेजे नहीं जा सके। कृपया पुनः प्रयास करें।"
          ),
        });
      }
    }, 350);
  };

  // Avatar upload
  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file type
    const validTypes = ["image/jpeg", "image/png", "image/webp"];
    if (!validTypes.includes(file.type)) {
      setSaveMessage({
        type: "error",
        text: t(
          "Please upload a JPG, PNG or WEBP image.",
          "कृपया JPG, PNG या WEBP इमेज अपलोड करें।"
        ),
      });
      return;
    }

    // Validate size (max 500KB)
    if (file.size > 500_000) {
      setSaveMessage({
        type: "error",
        text: t(
          "Image must be smaller than 500 KB.",
          "इमेज 500 KB से छोटी होनी चाहिए।"
        ),
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const saved = saveDemoAvatar(dataUrl);
      if (saved) {
        setAvatarUrl(dataUrl);
        setSaveMessage({
          type: "success",
          text: t("Photo updated.", "फोटो अपडेट हुई।"),
        });
        setTimeout(() => setSaveMessage(null), 3000);
      } else {
        setSaveMessage({
          type: "error",
          text: t(
            "Image too large for local demo storage. Try a smaller file.",
            "इमेज बहुत बड़ी है। छोटी फाइल चुनें।"
          ),
        });
      }
    };
    reader.readAsDataURL(file);

    // Reset input value so same file can be re-selected
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleAvatarRemove = () => {
    saveDemoAvatar(null);
    setAvatarUrl(null);
    setSaveMessage({
      type: "success",
      text: t("Photo removed.", "फोटो हटाई गई।"),
    });
    setTimeout(() => setSaveMessage(null), 3000);
  };

  // ------ Render ------

  if (isLoading || !profile) {
    return (
      <div className="min-h-screen bg-surface-secondary flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-text-muted" />
      </div>
    );
  }

  const initials = profile.fullName
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <ProtectedCustomerView
      pageTitle={t("Customer Profile", "ग्राहक प्रोफाइल")}
      pageDescription={t(
        "Please sign in with your registered mobile number to view and manage your profile.",
        "अपनी प्रोफाइल देखने और प्रबंधित करने के लिए कृपया अपने पंजीकृत मोबाइल नंबर से लॉगिन करें।"
      )}
    >
      <div className="min-h-screen bg-surface-secondary pb-24 md:pb-10">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6">
        {/* Page Header */}
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight">
            {t("My Profile", "मेरी प्रोफाइल")}
          </h1>
          <p className="text-xs sm:text-sm text-text-muted">
            {t(
              "Manage your personal details and preferences. Changes are saved locally for this demo.",
              "अपनी व्यक्तिगत जानकारी और प्राथमिकताएं प्रबंधित करें। परिवर्तन इस डेमो में स्थानीय रूप से सहेजे जाते हैं।"
            )}
          </p>
        </div>

        {/* Save / Error message banner */}
        {saveMessage && (
          <div
            className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-semibold ${
              saveMessage.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-red-50 border-red-200 text-red-700"
            }`}
          >
            {saveMessage.type === "success" ? (
              <Check className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{saveMessage.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* ========= Left Column: Profile Info ========= */}
          <div className="lg:col-span-8 space-y-6">
            {/* Avatar + Name Header Card */}
            <div className="rounded-2xl border border-border bg-white p-6 shadow-card">
              <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
                {/* Avatar */}
                <div className="relative group shrink-0">
                  <div className="h-20 w-20 rounded-full overflow-hidden border-2 border-border bg-surface-secondary flex items-center justify-center">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt={profile.fullName}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="text-xl font-black text-navy-800 select-none">
                        {initials}
                      </span>
                    )}
                  </div>
                  {/* Avatar actions overlay */}
                  <div className="absolute inset-0 h-20 w-20 rounded-full bg-navy-950/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="p-1.5 rounded-full bg-white/90 text-navy-950 hover:bg-white transition"
                      title={t("Upload photo", "फोटो अपलोड करें")}
                    >
                      <Camera className="h-3.5 w-3.5" />
                    </button>
                    {avatarUrl && (
                      <button
                        type="button"
                        onClick={handleAvatarRemove}
                        className="p-1.5 rounded-full bg-white/90 text-red-600 hover:bg-white transition"
                        title={t("Remove photo", "फोटो हटाएं")}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={handleAvatarUpload}
                  />
                </div>

                {/* Name + meta */}
                <div className="flex-1 text-center sm:text-left space-y-1.5">
                  <h2 className="text-lg sm:text-xl font-bold text-navy-950">
                    {profile.fullName}
                  </h2>
                  <p className="text-xs text-text-muted flex items-center justify-center sm:justify-start gap-1.5">
                    <Phone className="h-3.5 w-3.5" />
                    <span>{formatPhoneDisplay(profile.phone)}</span>
                  </p>
                  {profile.email && (
                    <p className="text-xs text-text-muted flex items-center justify-center sm:justify-start gap-1.5">
                      <Mail className="h-3.5 w-3.5" />
                      <span>{profile.email}</span>
                    </p>
                  )}
                  <div className="flex items-center justify-center sm:justify-start gap-3 pt-1">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                      <Shield className="h-3 w-3" />
                      {t("Demo Account", "डेमो खाता")}
                    </span>
                  </div>
                </div>

                {/* Edit button (view mode only) */}
                {!isEditing && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={startEditing}
                    className="font-semibold gap-1.5 shrink-0"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>{t("Edit Profile", "प्रोफाइल संपादित करें")}</span>
                  </Button>
                )}
              </div>
            </div>

            {/* Personal Details Card */}
            <div className="rounded-2xl border border-border bg-white shadow-card overflow-hidden">
              <div className="border-b border-border px-6 py-4">
                <h3 className="text-sm font-bold text-navy-950">
                  {t("Personal Details", "व्यक्तिगत जानकारी")}
                </h3>
              </div>

              <div className="px-6 py-5 space-y-4">
                {/* Full Name */}
                <div>
                  <label className="text-xs font-semibold text-text-secondary block mb-1.5">
                    {t("Full Name", "पूरा नाम")} <span className="text-red-500">*</span>
                  </label>
                  {isEditing ? (
                    <Input
                      value={editName}
                      onChange={(e) => {
                        setEditName(e.target.value);
                        if (errors.fullName) {
                          setErrors((prev) => ({
                            ...prev,
                            fullName: validateFullName(e.target.value),
                          }));
                        }
                      }}
                      onBlur={() =>
                        setErrors((prev) => ({
                          ...prev,
                          fullName: validateFullName(editName),
                        }))
                      }
                      icon={<User className="h-4 w-4" />}
                      error={errors.fullName || undefined}
                      placeholder={t("Enter your full name", "अपना पूरा नाम लिखें")}
                      required
                    />
                  ) : (
                    <div className="flex items-center gap-2.5 text-sm text-text-primary font-medium h-11 px-3.5 rounded-xl bg-surface-secondary border border-border">
                      <User className="h-4 w-4 text-text-muted shrink-0" />
                      <span>{profile.fullName}</span>
                    </div>
                  )}
                </div>

                {/* Mobile Number */}
                <div>
                  <label className="text-xs font-semibold text-text-secondary block mb-1.5">
                    {t("Mobile Number", "मोबाइल नंबर")} <span className="text-red-500">*</span>
                  </label>
                  {isEditing ? (
                    <div>
                      <div className="relative flex items-center">
                        <div className="absolute left-3.5 flex items-center pointer-events-none text-slate-400">
                          <Phone className="h-4 w-4" />
                        </div>
                        <span className="absolute left-10 text-sm text-text-secondary font-medium pointer-events-none select-none">
                          +91
                        </span>
                        <input
                          type="tel"
                          maxLength={10}
                          value={editPhone}
                          onChange={(e) => {
                            const val = e.target.value.replace(/\D/g, "").slice(0, 10);
                            setEditPhone(val);
                            if (errors.phone) {
                              setErrors((prev) => ({
                                ...prev,
                                phone: validatePhone(val),
                              }));
                            }
                          }}
                          onBlur={() =>
                            setErrors((prev) => ({
                              ...prev,
                              phone: validatePhone(editPhone),
                            }))
                          }
                          placeholder="9876543210"
                          className={`flex h-11 w-full rounded-xl border bg-white pl-[4.5rem] pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition duration-150 ${
                            errors.phone
                              ? "border-red-500 focus:ring-red-400"
                              : "border-slate-300"
                          }`}
                        />
                      </div>
                      {errors.phone && (
                        <p className="mt-1 text-xs text-red-600">{errors.phone}</p>
                      )}
                      <p className="mt-1 text-[10px] text-text-muted">
                        {t(
                          "Mobile number change does not imply verification in this demo.",
                          "इस डेमो में मोबाइल नंबर बदलने से सत्यापन नहीं होता।"
                        )}
                      </p>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2.5 text-sm text-text-primary font-medium h-11 px-3.5 rounded-xl bg-surface-secondary border border-border">
                      <Phone className="h-4 w-4 text-text-muted shrink-0" />
                      <span>{formatPhoneDisplay(profile.phone)}</span>
                    </div>
                  )}
                </div>

                {/* Email */}
                <div>
                  <label className="text-xs font-semibold text-text-secondary block mb-1.5">
                    {t("Email Address", "ईमेल पता")}{" "}
                    <span className="text-text-muted text-[10px] font-normal">
                      ({t("Optional", "वैकल्पिक")})
                    </span>
                  </label>
                  {isEditing ? (
                    <Input
                      type="email"
                      value={editEmail}
                      onChange={(e) => {
                        setEditEmail(e.target.value);
                        if (errors.email) {
                          setErrors((prev) => ({
                            ...prev,
                            email: validateEmail(e.target.value),
                          }));
                        }
                      }}
                      onBlur={() =>
                        setErrors((prev) => ({
                          ...prev,
                          email: validateEmail(editEmail),
                        }))
                      }
                      icon={<Mail className="h-4 w-4" />}
                      error={errors.email || undefined}
                      placeholder={t(
                        "your.email@example.com",
                        "aapka.email@example.com"
                      )}
                    />
                  ) : (
                    <div className="flex items-center gap-2.5 text-sm text-text-primary font-medium h-11 px-3.5 rounded-xl bg-surface-secondary border border-border">
                      <Mail className="h-4 w-4 text-text-muted shrink-0" />
                      <span className={profile.email ? "" : "text-text-muted"}>
                        {profile.email || t("Not provided", "प्रदान नहीं किया गया")}
                      </span>
                    </div>
                  )}
                </div>

                {/* Preferred Language */}
                <div>
                  <label className="text-xs font-semibold text-text-secondary block mb-1.5">
                    {t("Preferred Language", "पसंदीदा भाषा")}
                  </label>
                  {isEditing ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setEditLanguage("en")}
                        className={`flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-sm font-semibold transition ${
                          editLanguage === "en"
                            ? "border-navy-800 bg-navy-900 text-white"
                            : "border-border bg-white text-text-secondary hover:bg-surface-secondary"
                        }`}
                      >
                        <Globe className="h-4 w-4" />
                        English
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditLanguage("hi")}
                        className={`flex-1 flex items-center justify-center gap-2 h-11 rounded-xl border text-sm font-semibold transition ${
                          editLanguage === "hi"
                            ? "border-navy-800 bg-navy-900 text-white"
                            : "border-border bg-white text-text-secondary hover:bg-surface-secondary"
                        }`}
                      >
                        <Globe className="h-4 w-4" />
                        हिन्दी
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2.5 text-sm text-text-primary font-medium h-11 px-3.5 rounded-xl bg-surface-secondary border border-border">
                      <Globe className="h-4 w-4 text-text-muted shrink-0" />
                      <span>
                        {profile.preferredLanguage === "hi" ? "हिन्दी" : "English"}
                      </span>
                    </div>
                  )}
                </div>

                {/* Account Created */}
                {profile.createdAt && (
                  <div>
                    <label className="text-xs font-semibold text-text-secondary block mb-1.5">
                      {t("Account Created", "खाता बनाया गया")}
                    </label>
                    <div className="flex items-center gap-2.5 text-sm text-text-primary font-medium h-11 px-3.5 rounded-xl bg-surface-secondary border border-border">
                      <CalendarCheck2 className="h-4 w-4 text-text-muted shrink-0" />
                      <span>{formatDate(profile.createdAt)}</span>
                    </div>
                  </div>
                )}

                {/* Action buttons (edit mode) */}
                {isEditing && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-3 border-t border-border">
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      onClick={handleSave}
                      isLoading={isSaving}
                      className="font-bold gap-1.5 rounded-xl"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{t("Save Changes", "परिवर्तन सहेजें")}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleCancel}
                      disabled={isSaving}
                      className="font-semibold gap-1.5 rounded-xl"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>{t("Cancel", "रद्द करें")}</span>
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ========= Right Column: Quick Links ========= */}
          <div className="lg:col-span-4 space-y-4">
            {/* Quick Links Card */}
            <div className="rounded-2xl border border-border bg-white p-5 shadow-card space-y-4">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
                {t("Quick Links", "त्वरित लिंक")}
              </h3>

              <div className="space-y-1">
                <Link
                  href="/customer/addresses"
                  className="flex items-center justify-between gap-2.5 p-3 rounded-xl hover:bg-surface-secondary text-text-primary transition group"
                >
                  <div className="flex items-center gap-2.5">
                    <MapPin className="h-4 w-4 text-accent" />
                    <span className="text-xs font-semibold">
                      {t("Saved Addresses", "सुरक्षित पते")}
                    </span>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 text-text-muted group-hover:text-text-primary transition" />
                </Link>

                <Link
                  href="/customer/payment-methods"
                  className="flex items-center justify-between gap-2.5 p-3 rounded-xl hover:bg-surface-secondary text-text-primary transition group"
                >
                  <div className="flex items-center gap-2.5">
                    <CreditCard className="h-4 w-4 text-blue-600" />
                    <span className="text-xs font-semibold">
                      {t("Saved Payment Methods", "सुरक्षित भुगतान विधियां")}
                    </span>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 text-text-muted group-hover:text-text-primary transition" />
                </Link>

                <Link
                  href="/bookings"
                  className="flex items-center justify-between gap-2.5 p-3 rounded-xl hover:bg-surface-secondary text-text-primary transition group"
                >
                  <div className="flex items-center gap-2.5">
                    <CalendarCheck2 className="h-4 w-4 text-brand-500" />
                    <span className="text-xs font-semibold">
                      {t("My Bookings", "मेरी बुकिंग्स")}
                    </span>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 text-text-muted group-hover:text-text-primary transition" />
                </Link>

                <Link
                  href="/help"
                  className="flex items-center justify-between gap-2.5 p-3 rounded-xl hover:bg-surface-secondary text-text-primary transition group"
                >
                  <div className="flex items-center gap-2.5">
                    <HelpCircle className="h-4 w-4 text-amber-500" />
                    <span className="text-xs font-semibold">
                      {t("Help & Support", "सहायता व सपोर्ट")}
                    </span>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 text-text-muted group-hover:text-text-primary transition" />
                </Link>

                <button
                  type="button"
                  onClick={() => logout()}
                  className="w-full flex items-center justify-between gap-2.5 p-3 rounded-xl hover:bg-red-50 text-red-600 transition group text-left"
                >
                  <div className="flex items-center gap-2.5">
                    <LogOut className="h-4 w-4" />
                    <span className="text-xs font-semibold">
                      {t("Logout", "लॉगआउट")}
                    </span>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 text-red-400 group-hover:text-red-600 transition" />
                </button>
              </div>
            </div>

            {/* Language Preference (read-only quick toggle) */}
            {!isEditing && (
              <div className="rounded-2xl border border-border bg-white p-5 shadow-card">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-text-muted mb-3">
                  {t("Language / भाषा", "भाषा / Language")}
                </h3>
                <div className="flex items-center justify-between p-3 rounded-xl bg-surface-secondary border border-border">
                  <div className="flex items-center gap-2">
                    <Globe className="h-4 w-4 text-brand-500" />
                    <span className="text-xs font-semibold text-text-primary">
                      {language === "hi" ? "हिन्दी" : "English"}
                    </span>
                  </div>
                  <button
                    onClick={toggleLanguage}
                    className="text-xs font-bold text-brand-600 hover:underline"
                  >
                    {t("Switch", "बदलें")}
                  </button>
                </div>
              </div>
            )}

            {/* Demo notice */}
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-[11px] text-amber-800 leading-relaxed">
              <p className="font-bold mb-1">
                {t("Demo Persistence", "डेमो स्थायित्व")}
              </p>
              <p>
                {t(
                  "Profile changes are stored in your browser\u2019s local storage. They will persist across page refreshes but will be lost if you clear browser data.",
                  "प्रोफाइल परिवर्तन आपके ब्राउज़र के लोकल स्टोरेज में सहेजे जाते हैं। ये पेज रिफ्रेश के बाद भी बने रहेंगे लेकिन ब्राउज़र डेटा साफ करने पर मिट जाएंगे।"
                )}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Discard Changes Confirmation Modal */}
      {showDiscardConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-elevated space-y-4 text-center">
            <div className="mx-auto h-12 w-12 rounded-full bg-amber-100 flex items-center justify-center">
              <AlertCircle className="h-6 w-6 text-amber-600" />
            </div>
            <h4 className="text-sm font-bold text-navy-950">
              {t("Discard Changes?", "परिवर्तन हटाएं?")}
            </h4>
            <p className="text-xs text-text-muted leading-relaxed">
              {t(
                "You have unsaved changes. If you cancel now, your edits will be lost.",
                "आपके पास सहेजे नहीं गए परिवर्तन हैं। अभी रद्द करने पर आपके संपादन खो जाएंगे।"
              )}
            </p>
            <div className="flex gap-2.5 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowDiscardConfirm(false)}
                className="flex-1 font-semibold rounded-xl"
              >
                {t("Keep Editing", "संपादन जारी रखें")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={exitEditing}
                className="flex-1 font-semibold rounded-xl"
              >
                {t("Discard", "हटाएं")}
              </Button>
            </div>
          </div>
        </div>
      )}
      </div>
    </ProtectedCustomerView>
  );
}
