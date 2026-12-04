"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  User,
  Phone,
  Mail,
  Eye,
  EyeOff,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  UserPlus,
  KeyRound,
  RotateCcw,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Logo } from "@/components/common/Logo";

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function RegisterContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectUrl = searchParams.get("redirect") || "/profile";
  const { t } = useLanguage();
  const { register, verifyOtp, resendOtp, isLoading } = useAuth();

  // Wizard state: 'form' | 'otp'
  const [step, setStep] = useState<"form" | "otp">("form");

  // Form values
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [agreeTerms, setAgreeTerms] = useState(false);

  // OTP values
  const [otp, setOtp] = useState("");
  const [timer, setTimer] = useState(60);
  const [canResend, setCanResend] = useState(false);

  // Show / hide password states
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Field errors
  const [errors, setErrors] = useState<{
    fullName?: string;
    phone?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
    terms?: string;
    otp?: string;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Countdown timer for OTP resend
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (step === "otp" && timer > 0) {
      interval = setInterval(() => {
        setTimer((prev) => prev - 1);
      }, 1000);
    } else if (timer === 0) {
      setCanResend(true);
    }
    return () => clearInterval(interval);
  }, [step, timer]);

  const validateForm = () => {
    const errs: typeof errors = {};
    const trimmedName = fullName.trim();
    const cleanPhone = phone.replace(/\D/g, "");
    const trimmedEmail = email.trim();

    // Name validation
    if (!trimmedName) {
      errs.fullName = t("Full name is required.", "पूरा नाम दर्ज करना अनिवार्य है।");
    } else if (trimmedName.length < 2) {
      errs.fullName = t(
        "Full name must be at least 2 characters.",
        "पूरा नाम कम से कम 2 अक्षरों का होना चाहिए।"
      );
    }

    // Phone validation
    if (!cleanPhone) {
      errs.phone = t("Mobile number is required.", "मोबाइल नंबर दर्ज करना अनिवार्य है।");
    } else if (!INDIAN_MOBILE_REGEX.test(cleanPhone)) {
      errs.phone = t(
        "Enter a valid 10-digit Indian mobile number (starts with 6-9).",
        "वैध 10 अंकों का भारतीय मोबाइल नंबर दर्ज करें (6-9 से शुरू)।"
      );
    }

    // Email validation (optional)
    if (trimmedEmail && !EMAIL_REGEX.test(trimmedEmail)) {
      errs.email = t(
        "Enter a valid email address.",
        "कृपया एक मान्य ईमेल पता दर्ज करें।"
      );
    }

    // Password validation (min 8 characters)
    if (!password) {
      errs.password = t("Password is required.", "पासवर्ड दर्ज करना अनिवार्य है।");
    } else if (password.length < 8) {
      errs.password = t(
        "Password must be at least 8 characters long.",
        "पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।"
      );
    }

    // Confirm password match
    if (!confirmPassword) {
      errs.confirmPassword = t(
        "Please confirm your password.",
        "कृपया अपने पासवर्ड की पुष्टि करें।"
      );
    } else if (password !== confirmPassword) {
      errs.confirmPassword = t(
        "Passwords do not match.",
        "पासवर्ड मेल नहीं खा रहे हैं।"
      );
    }

    // Terms validation
    if (!agreeTerms) {
      errs.terms = t(
        "You must agree to the Terms of Service & Privacy Policy.",
        "आपको सेवा की शर्तों और गोपनीयता नीति से सहमत होना होगा।"
      );
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessNotice(null);

    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await register({
        fullName: fullName.trim(),
        phone: phone.replace(/\D/g, ""),
        password,
        email: email.trim() || undefined,
      });

      if (res.success) {
        setStep("otp");
        setTimer(res.cooldownSeconds || 60);
        setCanResend(false);
        setSuccessNotice(
          t(
            "Registration initiated! Enter the 6-digit verification code sent to your mobile.",
            "पंजीकरण आरंभ हो गया! अपने मोबाइल पर भेजा गया 6-अंकीय सत्यापन कोड दर्ज करें।"
          )
        );
      } else {
        setFormError(
          res.error ||
            t(
              "Registration failed. Please try again.",
              "पंजीकरण विफल रहा। कृपया पुनः प्रयास करें।"
            )
        );
      }
    } catch {
      setFormError(
        t(
          "Registration failed. Please try again.",
          "पंजीकरण विफल रहा। कृपया पुनः प्रयास करें।"
        )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanOtp = otp.trim();

    if (!cleanOtp || cleanOtp.length !== 6 || !/^\d{6}$/.test(cleanOtp)) {
      setErrors({
        otp: t(
          "Please enter a valid 6-digit numeric OTP.",
          "कृपया एक मान्य 6-अंकीय संख्यात्मक OTP दर्ज करें।"
        ),
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await verifyOtp(
        phone.replace(/\D/g, ""),
        cleanOtp,
        "CUSTOMER_REGISTRATION"
      );

      if (res.success) {
        router.push(redirectUrl);
      } else {
        setFormError(
          res.error ||
            t(
              "OTP verification failed. Please try again.",
              "OTP सत्यापन विफल रहा। कृपया पुनः प्रयास करें।"
            )
        );
      }
    } catch {
      setFormError(
        t(
          "Verification failed. Please check your OTP.",
          "सत्यापन विफल रहा। कृपया अपना OTP जांचें।"
        )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!canResend || isSubmitting) return;
    setFormError(null);
    setIsSubmitting(true);

    try {
      const res = await resendOtp(
        phone.replace(/\D/g, ""),
        "CUSTOMER_REGISTRATION"
      );
      if (res.success) {
        setTimer(res.cooldownSeconds || 60);
        setCanResend(false);
        setSuccessNotice(
          t(
            "New verification OTP sent to your phone.",
            "आपके फोन पर नया सत्यापन OTP भेजा गया है।"
          )
        );
      } else {
        setFormError(
          res.error ||
            t("Failed to resend OTP. Please wait.", "OTP पुनः भेजने में विफल।")
        );
      }
    } catch {
      setFormError(t("Network error. Try again.", "नेटवर्क त्रुटि। पुनः प्रयास करें।"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface-secondary flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-lg w-full space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-3 flex flex-col items-center">
          <Logo variant="full-shadow" size="lg" href="/" />
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight">
              {step === "form"
                ? t("Create Customer Account", "नया ग्राहक खाता बनाएं")
                : t("Verify Mobile Number", "मोबाइल नंबर सत्यापित करें")}
            </h1>
            <p className="text-xs sm:text-sm text-text-muted mt-1">
              {step === "form"
                ? t(
                    "Book verified home service experts across Lucknow with upfront pricing",
                    "पारदर्शी दरों पर लखनऊ भर में सत्यापित कारीगर व तकनीशियन बुक करें"
                  )
                : t(
                    `Enter 6-digit OTP sent to +91 ${phone}`,
                    `+91 ${phone} पर भेजा गया 6-अंकीय OTP दर्ज करें`
                  )}
            </p>
          </div>
        </div>

        {/* Form Card */}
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

          {step === "form" ? (
            <form onSubmit={handleRegister} className="space-y-4">
              {/* Full Name */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-text-primary block">
                  {t("Full Name", "पूरा नाम")}
                  <span className="text-red-500 ml-1">*</span>
                </label>
                <div className="relative">
                  <Input
                    type="text"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (errors.fullName)
                        setErrors((prev) => ({ ...prev, fullName: undefined }));
                    }}
                    placeholder="e.g. Dr. Rajeshwar Saxena"
                    className={`pl-10 font-semibold ${
                      errors.fullName ? "border-red-400 focus:border-red-500" : ""
                    }`}
                    disabled={isSubmitting}
                  />
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted pointer-events-none" />
                </div>
                {errors.fullName && (
                  <p className="text-[11px] text-red-600 font-medium flex items-center gap-1 mt-1">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span>{errors.fullName}</span>
                  </p>
                )}
              </div>

              {/* Mobile Number */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-text-primary block">
                  {t("Mobile Phone Number", "मोबाइल फोन नंबर")}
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

              {/* Email (Optional) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-text-primary block">
                    {t("Email Address", "ईमेल पता")}
                  </label>
                  <span className="text-[11px] text-text-muted">
                    {t("Optional", "वैकल्पिक")}
                  </span>
                </div>
                <div className="relative">
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errors.email)
                        setErrors((prev) => ({ ...prev, email: undefined }));
                    }}
                    placeholder="name@example.com"
                    className={`pl-10 ${
                      errors.email ? "border-red-400 focus:border-red-500" : ""
                    }`}
                    disabled={isSubmitting}
                  />
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted pointer-events-none" />
                </div>
                {errors.email && (
                  <p className="text-[11px] text-red-600 font-medium flex items-center gap-1 mt-1">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span>{errors.email}</span>
                  </p>
                )}
              </div>

              {/* Password */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-text-primary block">
                  {t("Password", "पासवर्ड")}
                  <span className="text-red-500 ml-1">*</span>
                </label>
                <div className="relative">
                  <Input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errors.password)
                        setErrors((prev) => ({ ...prev, password: undefined }));
                    }}
                    placeholder={t("At least 8 characters", "कम से कम 8 अक्षर")}
                    className={`pr-10 ${
                      errors.password ? "border-red-400 focus:border-red-500" : ""
                    }`}
                    disabled={isSubmitting}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-navy-950 transition p-1"
                    tabIndex={-1}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {errors.password && (
                  <p className="text-[11px] text-red-600 font-medium flex items-center gap-1 mt-1">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span>{errors.password}</span>
                  </p>
                )}
              </div>

              {/* Confirm Password */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-text-primary block">
                  {t("Confirm Password", "पासवर्ड की पुष्टि करें")}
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
                    placeholder={t("Re-type password", "पासवर्ड दोबारा लिखें")}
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
                    aria-label={
                      showConfirmPassword
                        ? "Hide confirm password"
                        : "Show confirm password"
                    }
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

              {/* Terms and Conditions Checkbox */}
              <div className="pt-2">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={agreeTerms}
                    onChange={(e) => {
                      setAgreeTerms(e.target.checked);
                      if (errors.terms)
                        setErrors((prev) => ({ ...prev, terms: undefined }));
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-border text-brand-600 focus:ring-brand-500 shrink-0"
                  />
                  <span className="text-xs text-text-secondary leading-snug">
                    {t(
                      "I agree to the KaamConnect Terms of Service, Privacy Policy, and understand that my account details will be stored securely.",
                      "मैं कामकनेक्ट की सेवा शर्तों व गोपनीयता नीति से सहमत हूँ और समझता हूँ कि मेरा खाता विवरण सुरक्षित रूप से सहेजा जाएगा।"
                    )}
                  </span>
                </label>
                {errors.terms && (
                  <p className="text-[11px] text-red-600 font-medium flex items-center gap-1 mt-1.5 ml-6">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span>{errors.terms}</span>
                  </p>
                )}
              </div>

              {/* Submit Button */}
              <Button
                type="submit"
                variant="default"
                size="lg"
                className="w-full font-bold rounded-2xl gap-2 justify-center shadow-md mt-2"
                isLoading={isSubmitting}
              >
                <UserPlus className="h-4 w-4" />
                <span>{t("Continue to OTP Verification", "OTP सत्यापन के लिए आगे बढ़ें")}</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </form>
          ) : (
            /* Step 2: OTP Verification */
            <form onSubmit={handleVerifyOtp} className="space-y-5">
              <div className="rounded-2xl bg-surface-secondary p-4 border border-border text-xs text-text-secondary space-y-1">
                <span className="font-bold text-navy-950 block">
                  {t("Mobile Verification Code", "मोबाइल सत्यापन कोड")}
                </span>
                <p>
                  {t(
                    `We sent a 6-digit OTP to +91 ${phone}. Enter it below to activate your account.`,
                    `हमने +91 ${phone} पर 6-अंकीय OTP भेजा है। अपना खाता सक्रिय करने हेतु नीचे दर्ज करें।`
                  )}
                </p>
                <p className="text-[11px] text-text-muted italic pt-1">
                  {t(
                    "Development mode: Check API server terminal logs for OTP if SMS provider is mock.",
                    "डेवलपमेंट मोड: यदि SMS प्रोवाइडर मॉक है तो API टर्मिनल लॉग में OTP देखें।"
                  )}
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-text-primary block">
                  {t("6-Digit OTP", "6-अंकीय OTP")}
                  <span className="text-red-500 ml-1">*</span>
                </label>
                <div className="relative">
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
                  <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted pointer-events-none" />
                </div>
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
                  onClick={handleResendOtp}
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

              <Button
                type="submit"
                variant="default"
                size="lg"
                className="w-full font-bold rounded-2xl gap-2 justify-center shadow-md"
                isLoading={isSubmitting}
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{t("Verify & Complete Registration", "सत्यापित करें व पंजीकरण पूर्ण करें")}</span>
                <ArrowRight className="h-4 w-4" />
              </Button>

              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={() => setStep("form")}
                  className="text-xs text-text-secondary hover:text-navy-950 font-semibold"
                >
                  {t("← Change mobile number", "← मोबाइल नंबर बदलें")}
                </button>
              </div>
            </form>
          )}

          {/* Link to Login */}
          <div className="text-center text-xs text-text-muted pt-3 border-t border-border/80">
            <p>
              {t("Already have a KaamConnect account?", "पहले से कामकनेक्ट खाता है?")}{" "}
              <Link
                href="/login"
                className="font-bold text-brand-600 hover:text-brand-700 hover:underline inline-flex items-center gap-0.5 ml-1"
              >
                <span>{t("Sign In here", "यहाँ लॉगिन करें")}</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </p>
          </div>
        </div>

        {/* Security badge footer */}
        <div className="flex items-center justify-center gap-2 text-center text-[11px] text-text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          <span>
            {t(
              "Argon2id password hashing + secure HMAC OTP verification with full audit trails.",
              "Argon2id पासवर्ड सुरक्षा + सुरक्षित HMAC OTP सत्यापन।"
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-surface-secondary flex items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-brand-500 border-t-transparent" />
        </div>
      }
    >
      <RegisterContent />
    </Suspense>
  );
}
