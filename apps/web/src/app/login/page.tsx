"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Phone,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  LogIn,
  KeyRound,
  RotateCcw,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Logo } from "@/components/common/Logo";

// Indian mobile regex: 10 digits starting with 6, 7, 8, or 9
const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectUrl = searchParams.get("redirect") || "/profile";
  const { t } = useLanguage();
  const { login, requestLoginOtp, loginWithOtp, isLoading } = useAuth();

  // Mode: "password" | "otp"
  const [mode, setMode] = useState<"password" | "otp">("password");

  // Common fields
  const [phone, setPhone] = useState("");

  // Password mode fields
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // OTP mode fields
  const [otpStep, setOtpStep] = useState<"request" | "verify">("request");
  const [otp, setOtp] = useState("");
  const [timer, setTimer] = useState(60);
  const [canResend, setCanResend] = useState(false);

  // Validation & alerts
  const [errors, setErrors] = useState<{
    phone?: string;
    password?: string;
    otp?: string;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Countdown timer for OTP resend
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (mode === "otp" && otpStep === "verify" && timer > 0) {
      interval = setInterval(() => {
        setTimer((prev) => prev - 1);
      }, 1000);
    } else if (timer === 0) {
      setCanResend(true);
    }
    return () => clearInterval(interval);
  }, [mode, otpStep, timer]);

  const validatePasswordMode = () => {
    const errs: { phone?: string; password?: string } = {};
    const cleanPhone = phone.replace(/\D/g, "");

    if (!cleanPhone) {
      errs.phone = t("Mobile number is required.", "मोबाइल नंबर दर्ज करना अनिवार्य है।");
    } else if (!INDIAN_MOBILE_REGEX.test(cleanPhone)) {
      errs.phone = t(
        "Enter a valid 10-digit Indian mobile number (starts with 6-9).",
        "वैध 10 अंकों का भारतीय मोबाइल नंबर दर्ज करें (6-9 से शुरू)।"
      );
    }

    if (!password) {
      errs.password = t("Password is required.", "पासवर्ड दर्ज करना अनिवार्य है।");
    } else if (password.length < 6) {
      errs.password = t(
        "Password must be at least 6 characters.",
        "पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।"
      );
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessNotice(null);

    if (!validatePasswordMode()) {
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await login(phone, password, rememberMe);
      if (res.success) {
        router.push(redirectUrl);
      } else {
        if (res.code === "ACCOUNT_TEMPORARILY_LOCKED") {
          setFormError(
            t(
              "Account locked for 15 minutes due to 5 consecutive failed attempts. Please try again later or reset password.",
              "5 बार गलत पासवर्ड दर्ज करने के कारण खाता 15 मिनट के लिए लॉक है। कृपया बाद में प्रयास करें।"
            )
          );
        } else {
          setFormError(
            res.error ||
              t(
                "Sign in failed. Please check your credentials.",
                "साइन इन विफल हुआ। कृपया अपनी जानकारी जांचें।"
              )
          );
        }
      }
    } catch {
      setFormError(
        t(
          "Sign in failed. Please check your credentials and try again.",
          "साइन इन विफल हुआ। कृपया अपनी जानकारी जांचें और पुनः प्रयास करें।"
        )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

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
      const res = await requestLoginOtp(cleanPhone);
      if (res.success) {
        setOtpStep("verify");
        setTimer(res.cooldownSeconds || 60);
        setCanResend(false);
        setSuccessNotice(
          t(
            "OTP sent to your registered mobile number.",
            "आपके पंजीकृत मोबाइल नंबर पर OTP भेजा गया है।"
          )
        );
      } else {
        setFormError(
          res.error ||
            t("Failed to send OTP. Please check mobile number.", "OTP भेजने में विफल।")
        );
      }
    } catch {
      setFormError(t("Failed to send OTP. Try again.", "OTP भेजने में विफल।"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyLoginOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanOtp = otp.trim();

    if (!cleanOtp || cleanOtp.length !== 6 || !/^\d{6}$/.test(cleanOtp)) {
      setErrors({
        otp: t(
          "Enter a valid 6-digit numeric OTP.",
          "मान्य 6-अंकीय OTP दर्ज करें।"
        ),
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await loginWithOtp(phone.replace(/\D/g, ""), cleanOtp);
      if (res.success) {
        router.push(redirectUrl);
      } else {
        setFormError(
          res.error ||
            t("Invalid OTP. Please check and try again.", "अमान्य OTP। पुनः प्रयास करें।")
        );
      }
    } catch {
      setFormError(t("OTP verification failed.", "OTP सत्यापन विफल रहा।"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFillDemo = async () => {
    setPhone("9811122334");
    setPassword("Password@123");
    setErrors({});
    setFormError(null);
    setIsSubmitting(true);
    const res = await login("9811122334", "Password@123", true);
    if (res.success) {
      router.push(redirectUrl);
    } else {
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
              {t("Customer Sign In", "ग्राहक लॉगिन")}
            </h1>
            <p className="text-xs sm:text-sm text-text-muted mt-1">
              {t(
                "Access your profile, bookings, and saved addresses in Lucknow",
                "लखनऊ में अपनी प्रोफाइल, बुकिंग और सुरक्षित पते देखें"
              )}
            </p>
          </div>
        </div>

        {/* Demo Credentials Callout */}
        <div className="rounded-2xl border border-brand-200 bg-brand-50/70 p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-700">
              <Sparkles className="h-4 w-4 text-brand-600" />
              <span>{t("Demo Testing Credentials", "डेमो टेस्टिंग क्रेडेंशियल")}</span>
            </span>
            <span className="text-[10px] font-bold uppercase tracking-wider text-brand-600 bg-white px-2 py-0.5 rounded-full border border-brand-200">
              {t("Instant Demo", "त्वरित डेमो")}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-white/90 p-2.5 rounded-xl border border-brand-200/60">
              <span className="text-[10px] text-text-muted block">{t("Mobile", "मोबाइल")}</span>
              <span className="font-mono font-bold text-navy-950">98111 22334</span>
            </div>
            <div className="bg-white/90 p-2.5 rounded-xl border border-brand-200/60">
              <span className="text-[10px] text-text-muted block">{t("Password", "पासवर्ड")}</span>
              <span className="font-mono font-bold text-navy-950">Password@123</span>
            </div>
          </div>

          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={handleFillDemo}
            className="w-full text-xs font-bold rounded-xl gap-2 justify-center shadow-sm"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{t("1-Click Demo Login", "1-क्लिक डेमो लॉगिन")}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Login Form Card */}
        <div className="rounded-3xl border border-border bg-white p-6 sm:p-8 shadow-card space-y-5">
          {/* Sign In Mode Switcher (Password vs OTP) */}
          <div className="flex rounded-xl bg-surface-secondary p-1 border border-border">
            <button
              type="button"
              onClick={() => {
                setMode("password");
                setFormError(null);
                setSuccessNotice(null);
              }}
              className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
                mode === "password"
                  ? "bg-white text-navy-950 shadow-sm"
                  : "text-text-muted hover:text-navy-900"
              }`}
            >
              {t("Password Sign In", "पासवर्ड लॉगिन")}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("otp");
                setOtpStep("request");
                setFormError(null);
                setSuccessNotice(null);
              }}
              className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
                mode === "otp"
                  ? "bg-white text-navy-950 shadow-sm"
                  : "text-text-muted hover:text-navy-900"
              }`}
            >
              {t("OTP Sign In", "OTP लॉगिन")}
            </button>
          </div>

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

          {mode === "password" ? (
            /* Mode 1: Password Form */
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              {/* Mobile Number Field */}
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

              {/* Password Field */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-text-primary block">
                    {t("Password", "पासवर्ड")}
                    <span className="text-red-500 ml-1">*</span>
                  </label>
                  <Link
                    href="/forgot-password"
                    className="text-xs font-bold text-brand-600 hover:text-brand-700 hover:underline"
                  >
                    {t("Forgot Password?", "पासवर्ड भूल गए?")}
                  </Link>
                </div>
                <div className="relative">
                  <Input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errors.password)
                        setErrors((prev) => ({ ...prev, password: undefined }));
                    }}
                    placeholder="••••••••"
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

              {/* Remember Me Toggle */}
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-4 w-4 rounded border-border text-brand-600 focus:ring-brand-500"
                  />
                  <span className="text-xs text-text-secondary font-medium">
                    {t("Remember me on this device", "इस डिवाइस पर मुझे याद रखें")}
                  </span>
                </label>
              </div>

              {/* Submit Button */}
              <Button
                type="submit"
                variant="default"
                size="lg"
                className="w-full font-bold rounded-2xl gap-2 justify-center shadow-md"
                isLoading={isSubmitting}
              >
                <LogIn className="h-4 w-4" />
                <span>{t("Sign In", "साइन इन करें")}</span>
                <ArrowRight className="h-4 w-4" />
              </Button>
            </form>
          ) : (
            /* Mode 2: Passwordless OTP Form */
            <div className="space-y-4">
              {otpStep === "request" ? (
                <form onSubmit={handleRequestOtp} className="space-y-4">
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
                              setErrors((prev) => ({
                                ...prev,
                                phone: undefined,
                              }));
                          }}
                          placeholder="9811122334"
                          className={`font-semibold tracking-wider ${
                            errors.phone
                              ? "border-red-400 focus:border-red-500"
                              : ""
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

                  <Button
                    type="submit"
                    variant="default"
                    size="lg"
                    className="w-full font-bold rounded-2xl gap-2 justify-center shadow-md"
                    isLoading={isSubmitting}
                  >
                    <KeyRound className="h-4 w-4" />
                    <span>{t("Send Login OTP", "लॉगिन OTP भेजें")}</span>
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </form>
              ) : (
                <form onSubmit={handleVerifyLoginOtp} className="space-y-4">
                  <div className="rounded-2xl bg-surface-secondary p-4 border border-border text-xs text-text-secondary space-y-1">
                    <span className="font-bold text-navy-950 block">
                      {t("Enter Login Code", "लॉगिन कोड दर्ज करें")}
                    </span>
                    <p>
                      {t(
                        `We sent a 6-digit OTP to +91 ${phone}`,
                        `हमने +91 ${phone} पर 6-अंकीय OTP भेजा है`
                      )}
                    </p>
                  </div>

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
                        t(
                          `Resend code in ${timer}s`,
                          `${timer}s में पुनः कोड भेजें`
                        )
                      ) : (
                        t("Didn't receive code?", "कोड नहीं मिला?")
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={handleRequestOtp}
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
                    <LogIn className="h-4 w-4" />
                    <span>{t("Verify & Sign In", "सत्यापित करें व साइन इन करें")}</span>
                    <ArrowRight className="h-4 w-4" />
                  </Button>

                  <div className="text-center pt-1">
                    <button
                      type="button"
                      onClick={() => setOtpStep("request")}
                      className="text-xs text-text-secondary hover:text-navy-950 font-semibold"
                    >
                      {t("← Change mobile number", "← मोबाइल नंबर बदलें")}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Links to Register and Partner */}
          <div className="space-y-3 pt-3 border-t border-border/80 text-center text-xs">
            <p className="text-text-muted">
              {t("New to KaamConnect?", "कामकनेक्ट पर पहली बार आए हैं?")}{" "}
              <Link
                href="/register"
                className="font-bold text-brand-600 hover:text-brand-700 hover:underline inline-flex items-center gap-0.5 ml-1"
              >
                <span>{t("Create Account", "नया खाता बनाएं")}</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </p>

            <div className="pt-2">
              <Link
                href="/provider/register"
                className="text-[11px] font-semibold text-text-muted hover:text-navy-950 transition"
              >
                {t(
                  "Are you a service technician? Register as Partner →",
                  "क्या आप एक सेवा तकनीशियन हैं? पार्टनर के रूप में जुड़ें →"
                )}
              </Link>
            </div>
          </div>
        </div>

        {/* Security badge footer */}
        <div className="flex items-center justify-center gap-2 text-center text-[11px] text-text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          <span>
            {t(
              "Protected by Argon2id, Refresh Token Rotation, and automated brute-force lockouts.",
              "Argon2id, रिफ्रेश टोकन रोटेशन व स्वचालित ब्रूट-फोर्स सुरक्षा से सुरक्षित।"
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-surface-secondary flex items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-brand-500 border-t-transparent" />
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
