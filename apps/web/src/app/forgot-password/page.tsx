"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Phone,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  AlertCircle,
  KeyRound,
  CheckCircle2,
  Lock,
  Eye,
  EyeOff,
  RotateCcw,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Logo } from "@/components/common/Logo";

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

export default function ForgotPasswordPage() {
  const { t } = useLanguage();
  const { forgotPassword, resetPassword, resendOtp, isLoading } = useAuth();

  // Wizard step: "request" | "reset" | "success"
  const [step, setStep] = useState<"request" | "reset" | "success">("request");

  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [timer, setTimer] = useState(60);
  const [canResend, setCanResend] = useState(false);

  const [errors, setErrors] = useState<{
    phone?: string;
    otp?: string;
    newPassword?: string;
    confirmPassword?: string;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Timer effect for OTP resend
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (step === "reset" && timer > 0) {
      interval = setInterval(() => {
        setTimer((prev) => prev - 1);
      }, 1000);
    } else if (timer === 0) {
      setCanResend(true);
    }
    return () => clearInterval(interval);
  }, [step, timer]);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessNotice(null);

    const cleanPhone = phone.replace(/\D/g, "");
    if (!cleanPhone || !INDIAN_MOBILE_REGEX.test(cleanPhone)) {
      setErrors({
        phone: t(
          "Enter a valid 10-digit Indian mobile number (starts with 6-9).",
          "वैध 10 अंकों का भारतीय मोबाइल नंबर दर्ज करें (6-9 से शुरू)।"
        ),
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await forgotPassword(cleanPhone);
      if (res.success) {
        setStep("reset");
        setTimer(res.cooldownSeconds || 60);
        setCanResend(false);
        setSuccessNotice(
          t(
            "If your mobile number is registered, you will receive a 6-digit password reset code.",
            "यदि आपका मोबाइल नंबर पंजीकृत है, तो आपको 6-अंकीय पासवर्ड रीसेट कोड प्राप्त होगा।"
          )
        );
      } else {
        setFormError(
          res.error ||
            t("Failed to request reset OTP.", "रीसेट OTP अनुरोध विफल रहा।")
        );
      }
    } catch {
      setFormError(t("Network error. Try again.", "नेटवर्क त्रुटि। पुनः प्रयास करें।"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessNotice(null);

    const errs: typeof errors = {};
    const cleanOtp = otp.trim();

    if (!cleanOtp || cleanOtp.length !== 6 || !/^\d{6}$/.test(cleanOtp)) {
      errs.otp = t(
        "Enter a valid 6-digit numeric OTP.",
        "मान्य 6-अंकीय OTP दर्ज करें।"
      );
    }

    if (!newPassword || newPassword.length < 8) {
      errs.newPassword = t(
        "New password must be at least 8 characters long.",
        "नया पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।"
      );
    }

    if (newPassword !== confirmPassword) {
      errs.confirmPassword = t(
        "Passwords do not match.",
        "पासवर्ड मेल नहीं खा रहे हैं।"
      );
    }

    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await resetPassword(
        phone.replace(/\D/g, ""),
        cleanOtp,
        newPassword
      );

      if (res.success) {
        setStep("success");
      } else {
        setFormError(
          res.error ||
            t(
              "Password reset failed. Please verify the OTP code.",
              "पासवर्ड रीसेट विफल रहा। कृपया OTP कोड जांचें।"
            )
        );
      }
    } catch {
      setFormError(
        t("Password reset request failed.", "पासवर्ड रीसेट अनुरोध विफल रहा।")
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (!canResend || isSubmitting) return;
    setFormError(null);
    setIsSubmitting(true);

    try {
      const res = await resendOtp(
        phone.replace(/\D/g, ""),
        "CUSTOMER_PASSWORD_RESET"
      );
      if (res.success) {
        setTimer(res.cooldownSeconds || 60);
        setCanResend(false);
        setSuccessNotice(
          t(
            "New reset code sent to your mobile.",
            "आपके मोबाइल पर नया रीसेट कोड भेजा गया है।"
          )
        );
      } else {
        setFormError(
          res.error ||
            t("Failed to resend code. Please wait.", "कोड पुनः भेजने में विफल।")
        );
      }
    } catch {
      setFormError(t("Failed to resend. Try again.", "पुनः भेजने में विफल।"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface-secondary flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-3 flex flex-col items-center">
          <Logo variant="full-shadow" size="lg" href="/" />
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight">
              {t("Reset Password", "पासवर्ड रीसेट करें")}
            </h1>
            <p className="text-xs sm:text-sm text-text-muted mt-1">
              {t(
                "Recover access to your KaamConnect customer account",
                "अपने कामकनेक्ट ग्राहक खाते की सुरक्षा पुनर्प्राप्त करें"
              )}
            </p>
          </div>
        </div>

        {/* Card */}
        <div className="rounded-3xl border border-border bg-white p-6 sm:p-8 shadow-card space-y-5">
          {formError && (
            <div className="flex items-center gap-2 rounded-xl bg-red-50 border border-red-200 p-3 text-xs font-semibold text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {successNotice && (
            <div className="flex items-center gap-2 rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>{successNotice}</span>
            </div>
          )}

          {step === "request" && (
            /* Step 1: Request OTP Form */
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div className="rounded-2xl bg-surface-secondary p-4 border border-border text-xs text-text-secondary space-y-1">
                <span className="font-bold text-navy-950 block">
                  {t("How password reset works", "पासवर्ड रीसेट कैसे काम करता है")}
                </span>
                <p>
                  {t(
                    "Enter your 10-digit registered mobile number. We will send a 6-digit OTP to reset your account password.",
                    "अपना 10 अंकों का पंजीकृत मोबाइल नंबर दर्ज करें। हम आपका पासवर्ड बदलने हेतु 6-अंकीय OTP भेजेंगे।"
                  )}
                </p>
              </div>

              {/* Mobile input */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-text-primary block">
                  {t("Registered Mobile Number", "पंजीकृत मोबाइल नंबर")}
                  <span className="text-red-500 ml-1">*</span>
                </label>
                <div className="flex gap-2">
                  <div className="flex items-center px-3 rounded-xl border border-border bg-surface-secondary text-xs font-bold text-text-secondary select-none">
                    🇮🇳 +91
                  </div>
                  <div className="relative flex-1">
                    <Input
                      type="tel"
                      maxLength={10}
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value.replace(/\D/g, ""));
                        if (errors.phone)
                          setErrors((prev) => ({ ...prev, phone: undefined }));
                      }}
                      placeholder="9811122334"
                      className={`font-semibold tracking-wider ${
                        errors.phone ? "border-red-400 focus:border-red-500" : ""
                      }`}
                      disabled={isSubmitting}
                      autoFocus
                    />
                    <Phone className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted pointer-events-none" />
                  </div>
                </div>
                {errors.phone && (
                  <p className="text-[11px] text-red-600 font-medium flex items-center gap-1 mt-1">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span>{errors.phone}</span>
                  </p>
                )}
              </div>

              {/* Submit button */}
              <Button
                type="submit"
                variant="default"
                size="lg"
                className="w-full font-bold rounded-2xl gap-2 justify-center shadow-md"
                isLoading={isSubmitting}
              >
                <KeyRound className="h-4 w-4" />
                <span>{t("Send Reset OTP", "रीसेट OTP भेजें")}</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </form>
          )}

          {step === "reset" && (
            /* Step 2: Reset Form with OTP + New Password */
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div className="rounded-2xl bg-surface-secondary p-4 border border-border text-xs text-text-secondary space-y-1">
                <span className="font-bold text-navy-950 block">
                  {t("Enter Verification Code", "सत्यापन कोड दर्ज करें")}
                </span>
                <p>
                  {t(
                    `We sent a 6-digit OTP to +91 ${phone}. Enter it along with your new password.`,
                    `हमने +91 ${phone} पर 6-अंकीय OTP भेजा है। नए पासवर्ड के साथ इसे दर्ज करें।`
                  )}
                </p>
              </div>

              {/* OTP */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-text-primary block">
                  {t("6-Digit OTP", "6-अंकीय OTP")}
                  <span className="text-red-500 ml-1">*</span>
                </label>
                <Input
                  type="text"
                  maxLength={6}
                  value={otp}
                  onChange={(e) => {
                    setOtp(e.target.value.replace(/\D/g, ""));
                    if (errors.otp)
                      setErrors((prev) => ({ ...prev, otp: undefined }));
                  }}
                  placeholder="123456"
                  className="text-center font-mono text-xl tracking-[0.4em] font-bold"
                  autoFocus
                  disabled={isSubmitting}
                />
                {errors.otp && (
                  <p className="text-[11px] text-red-600 font-medium flex items-center gap-1 mt-1">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span>{errors.otp}</span>
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-text-muted">
                  {timer > 0 ? (
                    t(`Resend code in ${timer}s`, `${timer}s में पुनः कोड भेजें`)
                  ) : (
                    t("Didn't receive code?", "कोड नहीं मिला?")
                  )}
                </span>
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={!canResend || isSubmitting}
                  className={`font-bold inline-flex items-center gap-1 transition ${
                    canResend
                      ? "text-brand-600 hover:text-brand-700 cursor-pointer"
                      : "text-text-muted cursor-not-allowed"
                  }`}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t("Resend OTP", "OTP पुनः भेजें")}</span>
                </button>
              </div>

              {/* New Password */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-text-primary block">
                  {t("New Password", "नया पासवर्ड")}
                  <span className="text-red-500 ml-1">*</span>
                </label>
                <div className="relative">
                  <Input
                    type={showPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (errors.newPassword)
                        setErrors((prev) => ({
                          ...prev,
                          newPassword: undefined,
                        }));
                    }}
                    placeholder={t("At least 8 characters", "कम से कम 8 अक्षर")}
                    className={`pr-10 ${
                      errors.newPassword ? "border-red-400 focus:border-red-500" : ""
                    }`}
                    disabled={isSubmitting}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-navy-950 transition p-1"
                    tabIndex={-1}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {errors.newPassword && (
                  <p className="text-[11px] text-red-600 font-medium flex items-center gap-1 mt-1">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span>{errors.newPassword}</span>
                  </p>
                )}
              </div>

              {/* Confirm New Password */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-text-primary block">
                  {t("Confirm New Password", "नए पासवर्ड की पुष्टि करें")}
                  <span className="text-red-500 ml-1">*</span>
                </label>
                <div className="relative">
                  <Input
                    type={showConfirmPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (errors.confirmPassword)
                        setErrors((prev) => ({
                          ...prev,
                          confirmPassword: undefined,
                        }));
                    }}
                    placeholder={t("Re-type new password", "नया पासवर्ड दोबारा लिखें")}
                    className={`pr-10 ${
                      errors.confirmPassword
                        ? "border-red-400 focus:border-red-500"
                        : ""
                    }`}
                    disabled={isSubmitting}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-navy-950 transition p-1"
                    tabIndex={-1}
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {errors.confirmPassword && (
                  <p className="text-[11px] text-red-600 font-medium flex items-center gap-1 mt-1">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span>{errors.confirmPassword}</span>
                  </p>
                )}
              </div>

              {/* Submit */}
              <Button
                type="submit"
                variant="default"
                size="lg"
                className="w-full font-bold rounded-2xl gap-2 justify-center shadow-md"
                isLoading={isSubmitting}
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{t("Reset Password", "पासवर्ड रीसेट करें")}</span>
                <ArrowRight className="h-4 w-4" />
              </Button>

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => setStep("request")}
                  className="text-xs text-text-secondary hover:text-navy-950 font-semibold"
                >
                  {t("← Change mobile number", "← मोबाइल नंबर बदलें")}
                </button>
              </div>
            </form>
          )}

          {step === "success" && (
            /* Step 3: Success Screen */
            <div className="space-y-4 animate-in fade-in duration-200">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-5 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-emerald-100 text-emerald-700 shrink-0">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-sm font-bold text-emerald-950">
                      {t("Password Successfully Reset", "पासवर्ड सफलतापूर्वक रीसेट हो गया")}
                    </h2>
                    <p className="text-xs text-emerald-800 leading-relaxed">
                      {t(
                        "Your account password has been updated securely. All other active sessions have been revoked for your safety. You can now log in with your new password.",
                        "आपका पासवर्ड सुरक्षित रूप से बदल दिया गया है। आपकी सुरक्षा हेतु अन्य सभी सत्र समाप्त कर दिए गए हैं। अब आप अपने नए पासवर्ड से लॉगिन कर सकते हैं।"
                      )}
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-2">
                <Link href="/login" className="block w-full">
                  <Button
                    variant="default"
                    size="lg"
                    className="w-full font-bold rounded-2xl gap-2 justify-center"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>{t("Proceed to Sign In", "साइन इन के लिए आगे बढ़ें")}</span>
                  </Button>
                </Link>
              </div>
            </div>
          )}

          {/* Back to Login link */}
          {step !== "success" && (
            <div className="text-center text-xs text-text-muted pt-3 border-t border-border/80">
              <Link
                href="/login"
                className="font-bold text-text-secondary hover:text-navy-900 inline-flex items-center gap-1.5 transition"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{t("Back to Sign In", "साइन इन पर वापस जाएं")}</span>
              </Link>
            </div>
          )}
        </div>

        {/* Security badge footer */}
        <div className="flex items-center justify-center gap-2 text-center text-[11px] text-text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          <span>
            {t(
              "Account verification strictly follows TRAI DLT and DPDP guidelines.",
              "खाता सत्यापन ट्राई डीएलटी व डिजिटल व्यक्तिगत डेटा सुरक्षा नियमों के अनुरूप है।"
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
