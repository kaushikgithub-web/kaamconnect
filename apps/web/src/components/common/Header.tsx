"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  MapPin,
  Globe,
  Briefcase,
  User,
  ChevronDown,
  Menu,
  X,
  Phone,
  ShieldCheck,
  LogOut,
  LogIn,
  UserPlus,
  CreditCard,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useLocation } from "@/context/LocationContext";
import { useAuth } from "@/context/AuthContext";
import { CITY_HUBS, LUCKNOW_LOCALITIES } from "@/lib/constants";
import { Logo } from "@/components/common/Logo";
import { Button } from "@/components/ui/Button";

export const Header: React.FC = () => {
  const { language, toggleLanguage, t } = useLanguage();
  const { selectedCity, setSelectedCity, pincode, setPincode, isDetecting, detectLocation } =
    useLocation();
  const { isLoggedIn, user, logout } = useAuth();

  const [isLocationOpen, setIsLocationOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border bg-white shadow-xs">
      {/* Top Utility Strip */}
      <div className="hidden md:flex items-center justify-between border-b border-border/60 bg-surface-secondary px-6 py-1.5 text-xs text-text-secondary">
        <div className="flex items-center gap-4">
          <span className="font-medium text-navy-800">
            {t("Hyperlocal Home & Construction Services — Lucknow Hub", "हाइपरलोकल घरेलू एवं निर्माण सेवाएं — लखनऊ केंद्र")}
          </span>
          <span className="text-slate-300">|</span>
          <span className="text-text-muted">
            {t("Standard Published Pricing • Verified Craftsmen", "मानक दर सूची • सत्यापित कारीगर")}
          </span>
        </div>
        <div className="flex items-center gap-5">
          <a
            href="tel:18001235226"
            className="flex items-center gap-1.5 text-text-secondary hover:text-navy-900 transition font-medium"
          >
            <Phone className="h-3 w-3 text-accent" />
            <span>1800-123-5226</span>
          </a>
          <span className="text-slate-300">•</span>
          <Link
            href="/admin"
            className="flex items-center gap-1 text-text-secondary hover:text-navy-900 transition"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            <span>Admin</span>
          </Link>
        </div>
      </div>

      {/* Main Navigation Bar */}
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        {/* Left: Brand Logo */}
        <div className="flex items-center gap-6">
          <Logo variant="full" size="md" href="/" />
        </div>

        {/* Middle: Primary Navigation Links */}
        <nav className="hidden lg:flex items-center gap-8 text-sm font-semibold text-text-primary">
          <Link
            href="/services"
            className="hover:text-accent transition-colors"
          >
            {t("Services", "सेवाएं")}
          </Link>
          <a
            href="/#how-it-works"
            className="hover:text-accent transition-colors"
          >
            {t("How It Works", "कार्य प्रणाली")}
          </a>
          <a
            href="/#about-us"
            className="hover:text-accent transition-colors"
          >
            {t("About Us", "हमारे बारे में")}
          </a>
        </nav>

        {/* Right: Actions */}
        <div className="flex items-center gap-2 sm:gap-2.5">
          {/* Location Selector */}
          <div className="relative">
            <button
              onClick={() => setIsLocationOpen(!isLocationOpen)}
              className="flex items-center gap-1.5 rounded-lg border border-border bg-surface-secondary px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-slate-100 transition"
              aria-label="Select Location"
            >
              <MapPin className="h-3.5 w-3.5 text-accent shrink-0" />
              <span className="max-w-[110px] truncate">
                {selectedCity.name === "Lucknow" ? "Lucknow" : selectedCity.name}
              </span>
              <ChevronDown className="h-3 w-3 text-text-muted" />
            </button>

            {isLocationOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-xl border border-border bg-white p-4 shadow-elevated z-50 animate-in fade-in slide-in-from-top-2">
                <div className="flex items-center justify-between border-b border-border pb-2.5 mb-3">
                  <div>
                    <h4 className="text-xs font-bold text-navy-900">
                      {t("Select Service Location", "सेवा क्षेत्र चुनें")}
                    </h4>
                    <p className="text-[11px] text-text-muted">
                      {t("Active Hub: Lucknow, Uttar Pradesh", "सक्रिय हब: लखनऊ, उत्तर प्रदेश")}
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      detectLocation();
                      setIsLocationOpen(false);
                    }}
                    disabled={isDetecting}
                    className="text-[11px] font-semibold text-accent hover:underline flex items-center gap-1"
                  >
                    <MapPin className="h-3 w-3" />
                    {isDetecting ? "Detecting..." : "Detect GPS"}
                  </button>
                </div>

                {/* Lucknow Localities Quick Selection */}
                <div className="mb-3">
                  <span className="text-[11px] font-bold text-text-secondary uppercase tracking-wider block mb-1.5">
                    {t("Popular Lucknow Localities", "लखनऊ के प्रमुख क्षेत्र")}
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {LUCKNOW_LOCALITIES.slice(0, 6).map((loc) => (
                      <button
                        key={loc.pin}
                        onClick={() => {
                          const lucknowCity = CITY_HUBS.find((c) => c.id === "lucknow") || CITY_HUBS[0];
                          setSelectedCity(lucknowCity);
                          setPincode(loc.pin);
                          setIsLocationOpen(false);
                        }}
                        className={`text-left text-xs px-2.5 py-1.5 rounded-md transition ${
                          pincode === loc.pin
                            ? "bg-navy-900 text-white font-semibold"
                            : "bg-surface-secondary text-text-primary hover:bg-slate-200/70"
                        }`}
                      >
                        <div className="font-medium truncate">{loc.name}</div>
                        <div className={`text-[10px] ${pincode === loc.pin ? "text-slate-200" : "text-text-muted"}`}>
                          PIN: {loc.pin}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Other Supported Cities */}
                <div className="pt-2 border-t border-border">
                  <span className="text-[11px] font-bold text-text-secondary uppercase tracking-wider block mb-1.5">
                    {t("Other Service Cities", "अन्य सेवा शहर")}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {CITY_HUBS.map((city) => (
                      <button
                        key={city.id}
                        onClick={() => {
                          setSelectedCity(city);
                          if (city.pincodes.length > 0) {
                            setPincode(city.pincodes[0]);
                          }
                          setIsLocationOpen(false);
                        }}
                        className={`text-xs px-2.5 py-1 rounded-md border ${
                          selectedCity.id === city.id
                            ? "border-navy-900 bg-navy-900 text-white font-semibold"
                            : "border-border bg-white text-text-secondary hover:bg-surface-secondary"
                        }`}
                      >
                        {city.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Hindi / English Language Option */}
          <button
            onClick={toggleLanguage}
            className="flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-semibold text-navy-900 hover:bg-surface-secondary transition"
            title="Switch Language (हिन्दी / English)"
          >
            <Globe className="h-3.5 w-3.5 text-text-secondary" />
            <span>{language === "en" ? "हिन्दी" : "English"}</span>
          </button>

          {/* Become a Partner */}
          <Link href="/provider/register" className="hidden xl:inline-flex">
            <Button
              variant="outline"
              size="sm"
              className="border-navy-800 text-navy-900 hover:bg-slate-100 font-semibold gap-1.5"
            >
              <Briefcase className="h-3.5 w-3.5 text-navy-800" />
              <span>{t("Become a Partner", "कारीगर पार्टनर")}</span>
            </Button>
          </Link>

          {/* CONDITIONAL AUTH NAVIGATION (Desktop) */}
          {isLoggedIn ? (
            <>
              {/* My Bookings */}
              <Link href="/bookings" className="hidden md:inline-flex">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-text-primary hover:text-navy-900 hover:bg-surface-secondary font-semibold"
                >
                  {t("My Bookings", "मेरी बुकिंग")}
                </Button>
              </Link>

              {/* Addresses */}
              <Link href="/customer/addresses" className="hidden lg:inline-flex">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-text-primary hover:text-navy-900 hover:bg-surface-secondary font-semibold gap-1.5"
                >
                  <MapPin className="h-3.5 w-3.5 text-accent" />
                  {t("Addresses", "पते")}
                </Button>
              </Link>

              {/* Profile Link */}
              <Link href="/profile" className="hidden sm:inline-flex">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-navy-900 hover:bg-surface-secondary font-semibold gap-1.5 bg-slate-50 border border-border/70"
                >
                  <User className="h-3.5 w-3.5 text-accent" />
                  <span className="max-w-[120px] truncate">
                    {user?.fullName?.split(" ")[0] || t("Profile", "प्रोफाइल")}
                  </span>
                </Button>
              </Link>

              {/* Logout Button */}
              <button
                type="button"
                onClick={() => logout()}
                className="hidden sm:inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:text-red-700 hover:bg-red-50 px-2.5 py-1.5 rounded-lg transition"
                title={t("Logout from demo session", "डेमो सत्र से लॉगआउट करें")}
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{t("Logout", "लॉगआउट")}</span>
              </button>
            </>
          ) : (
            <>
              {/* Signed-out state: Login & Register */}
              <Link href="/login">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-navy-950 hover:bg-surface-secondary font-semibold gap-1.5"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  <span>{t("Login", "लॉगिन")}</span>
                </Button>
              </Link>

              <Link href="/register" className="hidden sm:inline-flex">
                <Button
                  variant="default"
                  size="sm"
                  className="bg-navy-900 hover:bg-navy-950 text-white font-semibold gap-1.5 rounded-xl shadow-xs"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>{t("Create Account", "रजिस्टर")}</span>
                </Button>
              </Link>
            </>
          )}

          {/* Mobile Hamburger Toggle */}
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="inline-flex lg:hidden p-2 rounded-lg text-navy-900 hover:bg-surface-secondary"
            aria-label="Toggle Navigation Menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Responsive Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-border bg-white px-4 py-4 space-y-3 animate-in slide-in-from-top duration-150">
          <div className="flex items-center justify-between pb-3 border-b border-border">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-navy-900">
              <MapPin className="h-4 w-4 text-accent" />
              <span>
                {selectedCity.name} ({pincode})
              </span>
            </div>
            <button
              onClick={() => {
                setIsLocationOpen(true);
                setMobileMenuOpen(false);
              }}
              className="text-xs text-accent font-semibold underline"
            >
              {t("Change City", "शहर बदलें")}
            </button>
          </div>

          {/* User status card in mobile menu */}
          {isLoggedIn && user ? (
            <div className="flex items-center justify-between p-3 rounded-xl bg-surface-secondary border border-border">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-full bg-navy-900 text-white flex items-center justify-center font-bold text-xs">
                  {user.fullName ? user.fullName[0].toUpperCase() : "U"}
                </div>
                <div>
                  <p className="text-xs font-bold text-navy-950 leading-tight">
                    {user.fullName}
                  </p>
                  <p className="text-[10px] text-text-muted">
                    +91 {user.phone}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  logout();
                  setMobileMenuOpen(false);
                }}
                className="text-xs font-semibold text-red-600 hover:text-red-700 p-1"
              >
                {t("Logout", "लॉगआउट")}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 pb-2 border-b border-border">
              <Link
                href="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-border text-xs font-bold text-navy-950 hover:bg-surface-secondary"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>{t("Login", "लॉगिन")}</span>
              </Link>
              <Link
                href="/register"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-navy-900 text-white text-xs font-bold hover:bg-navy-950"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>{t("Register", "रजिस्टर")}</span>
              </Link>
            </div>
          )}

          <div className="flex flex-col space-y-1 text-sm font-medium text-text-primary">
            <Link
              href="/services"
              onClick={() => setMobileMenuOpen(false)}
              className="px-3 py-2 rounded-lg hover:bg-surface-secondary transition"
            >
              {t("All Services", "सभी सेवाएं")}
            </Link>
            <a
              href="/#how-it-works"
              onClick={() => setMobileMenuOpen(false)}
              className="px-3 py-2 rounded-lg hover:bg-surface-secondary transition"
            >
              {t("How It Works", "कार्य प्रणाली")}
            </a>
            <a
              href="/#about-us"
              onClick={() => setMobileMenuOpen(false)}
              className="px-3 py-2 rounded-lg hover:bg-surface-secondary transition"
            >
              {t("About Us", "हमारे बारे में")}
            </a>

            {/* Authenticated Links in Mobile Drawer */}
            {isLoggedIn && (
              <>
                <Link
                  href="/bookings"
                  onClick={() => setMobileMenuOpen(false)}
                  className="px-3 py-2 rounded-lg hover:bg-surface-secondary transition"
                >
                  {t("My Bookings", "मेरी बुकिंग")}
                </Link>
                <Link
                  href="/profile"
                  onClick={() => setMobileMenuOpen(false)}
                  className="px-3 py-2 rounded-lg hover:bg-surface-secondary transition"
                >
                  {t("My Profile", "मेरी प्रोफाइल")}
                </Link>
                <Link
                  href="/customer/addresses"
                  onClick={() => setMobileMenuOpen(false)}
                  className="px-3 py-2 rounded-lg hover:bg-surface-secondary transition"
                >
                  {t("Saved Addresses", "सुरक्षित पते")}
                </Link>
                <Link
                  href="/customer/payment-methods"
                  onClick={() => setMobileMenuOpen(false)}
                  className="px-3 py-2 rounded-lg hover:bg-surface-secondary transition flex items-center justify-between"
                >
                  <span>{t("Payment Methods", "भुगतान विधियां")}</span>
                  <CreditCard className="h-3.5 w-3.5 text-text-muted" />
                </Link>
              </>
            )}

            <Link
              href="/provider/register"
              onClick={() => setMobileMenuOpen(false)}
              className="px-3 py-2 rounded-lg bg-orange-50 text-accent font-semibold transition"
            >
              {t("Become a Service Partner", "कारीगर पार्टनर बनें")}
            </Link>
            <Link
              href="/admin"
              onClick={() => setMobileMenuOpen(false)}
              className="px-3 py-2 rounded-lg text-text-muted hover:text-navy-900 transition text-xs"
            >
              Admin Operations Portal
            </Link>
          </div>
        </div>
      )}
    </header>
  );
};