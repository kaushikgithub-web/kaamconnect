"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import {
  Calendar,
  Clock,
  MapPin,
  ShieldCheck,
  ChevronRight,
  Sparkles,
  Search,
  Filter,
  ArrowUpDown,
  FileText,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Truck,
  RotateCcw,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { SAMPLE_BOOKINGS } from "@/lib/constants";
import { getDemoBookings } from "@/lib/storage";
import { Booking, BookingStatus } from "@/types";
import { getStatusConfig } from "@/lib/statusConfig";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

type TabKey = "ALL" | "ACTIVE" | "UPCOMING" | "COMPLETED" | "CANCELLED";
type SortOption = "NEWEST" | "OLDEST";

export default function MyBookingsPage() {
  const { t, language } = useLanguage();
  const [bookings, setBookings] = useState<Booking[]>(SAMPLE_BOOKINGS);
  const [activeTab, setActiveTab] = useState<TabKey>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [sortBy, setSortBy] = useState<SortOption>("NEWEST");

  useEffect(() => {
    setBookings(getDemoBookings());
  }, []);

  // Summary statistics
  const stats = useMemo(() => {
    const total = bookings.length;
    const active = bookings.filter((b) =>
      [
        "REQUESTED",
        "UNDER_REVIEW",
        "PROVIDER_ASSIGNMENT_PENDING",
        "PROVIDER_ASSIGNED",
        "PROVIDER_ACCEPTED",
        "QUOTATION_PENDING",
        "QUOTATION_SUBMITTED",
        "ON_THE_WAY",
        "WORK_STARTED",
        "IN_PROGRESS",
        "ASSIGNED",
        "PAYMENT_PENDING",
        "DISPUTED",
      ].includes(b.status)
    ).length;
    const upcoming = bookings.filter((b) => {
      const isTodayOrFuture = b.scheduledDate?.toLowerCase().includes("tomorrow") ||
        b.scheduledDate?.toLowerCase().includes("today") ||
        b.scheduledDate?.toLowerCase().includes("day after") ||
        new Date(b.scheduledDate || "").getTime() >= Date.now() - 86400000;
      return isTodayOrFuture && b.status !== "COMPLETED" && b.status !== "CANCELLED";
    }).length;
    const completed = bookings.filter(
      (b) => b.status === "COMPLETED" || b.status === "PAID" || b.status === "SETTLED"
    ).length;
    const cancelled = bookings.filter((b) => b.status === "CANCELLED").length;

    return { total, active, upcoming, completed, cancelled };
  }, [bookings]);

  // Filtering & Sorting
  const filteredBookings = useMemo(() => {
    return bookings
      .filter((bkg) => {
        // Tab filter
        if (activeTab === "ACTIVE") {
          const isAct = [
            "REQUESTED",
            "UNDER_REVIEW",
            "PROVIDER_ASSIGNMENT_PENDING",
            "PROVIDER_ASSIGNED",
            "PROVIDER_ACCEPTED",
            "QUOTATION_PENDING",
            "QUOTATION_SUBMITTED",
            "ON_THE_WAY",
            "WORK_STARTED",
            "IN_PROGRESS",
            "ASSIGNED",
            "PAYMENT_PENDING",
            "DISPUTED",
          ].includes(bkg.status);
          if (!isAct) return false;
        } else if (activeTab === "UPCOMING") {
          if (bkg.status === "COMPLETED" || bkg.status === "CANCELLED") return false;
        } else if (activeTab === "COMPLETED") {
          if (bkg.status !== "COMPLETED" && bkg.status !== "PAID" && bkg.status !== "SETTLED") {
            return false;
          }
        } else if (activeTab === "CANCELLED") {
          if (bkg.status !== "CANCELLED") return false;
        }

        // Status filter dropdown
        if (statusFilter !== "ALL" && bkg.status !== statusFilter) {
          return false;
        }

        // Search filter (Code, Name En, Name Hi, Category)
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const matchCode = (bkg.bookingReference || bkg.bookingCode || bkg.id)
            .toLowerCase()
            .includes(q);
          const matchName = bkg.serviceName.toLowerCase().includes(q);
          const matchNameHi = bkg.serviceNameHi ? bkg.serviceNameHi.includes(q) : false;
          const matchCat = bkg.category ? bkg.category.toLowerCase().includes(q) : false;
          if (!matchCode && !matchName && !matchNameHi && !matchCat) {
            return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        const timeA = new Date(a.createdAt || 0).getTime();
        const timeB = new Date(b.createdAt || 0).getTime();
        return sortBy === "NEWEST" ? timeB - timeA : timeA - timeB;
      });
  }, [bookings, activeTab, statusFilter, searchQuery, sortBy]);

  return (
    <div className="min-h-screen bg-surface-secondary py-8 sm:py-12">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight">
              {t("My Bookings", "मेरी बुकिंग्स")}
            </h1>
            <p className="text-xs sm:text-sm text-text-secondary">
              {t(
                "Manage all your home service appointments, live tracking, quotations and invoices.",
                "अपनी सभी होम सर्विस बुकिंग, लाइव ट्रैकिंग, कोटेशन और रसीदें यहाँ देखें।"
              )}
            </p>
          </div>

          <Link href="/services">
            <Button variant="accent" size="sm" className="font-bold rounded-xl gap-1.5 shadow-subtle">
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t("Book a Service", "नई सेवा बुक करें")}</span>
            </Button>
          </Link>
        </div>

        {/* Summary Statistics Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            {
              key: "ALL" as const,
              labelEn: "Total Bookings",
              labelHi: "कुल बुकिंग्स",
              count: stats.total,
              color: "text-navy-900",
            },
            {
              key: "ACTIVE" as const,
              labelEn: "Active Jobs",
              labelHi: "चालू कार्य",
              count: stats.active,
              color: "text-amber-600",
            },
            {
              key: "UPCOMING" as const,
              labelEn: "Upcoming",
              labelHi: "आगामी",
              count: stats.upcoming,
              color: "text-blue-600",
            },
            {
              key: "COMPLETED" as const,
              labelEn: "Completed",
              labelHi: "पूर्ण कार्य",
              count: stats.completed,
              color: "text-emerald-600",
            },
            {
              key: "CANCELLED" as const,
              labelEn: "Cancelled",
              labelHi: "निरस्त",
              count: stats.cancelled,
              color: "text-red-600",
            },
          ].map((item) => (
            <button
              key={item.key}
              onClick={() => setActiveTab(item.key)}
              className={`p-3.5 rounded-2xl border text-left transition ${
                activeTab === item.key
                  ? "border-navy-900 bg-white shadow-subtle ring-1 ring-navy-900"
                  : "border-border bg-white hover:bg-slate-50"
              }`}
            >
              <div className="text-[11px] font-semibold text-text-muted truncate">
                {language === "hi" ? item.labelHi : item.labelEn}
              </div>
              <div className={`text-xl font-black mt-0.5 ${item.color}`}>{item.count}</div>
            </button>
          ))}
        </div>

        {/* Filter & Search Bar */}
        <div className="rounded-2xl border border-border bg-white p-4 shadow-subtle space-y-3">
          {/* Tabs */}
          <div className="flex flex-wrap gap-1.5 border-b border-border/80 pb-3">
            {[
              { key: "ALL" as const, labelEn: "All Bookings", labelHi: "सभी", count: stats.total },
              { key: "ACTIVE" as const, labelEn: "Active", labelHi: "सक्रिय", count: stats.active },
              { key: "UPCOMING" as const, labelEn: "Upcoming", labelHi: "आगामी", count: stats.upcoming },
              { key: "COMPLETED" as const, labelEn: "Completed", labelHi: "पूर्ण", count: stats.completed },
              { key: "CANCELLED" as const, labelEn: "Cancelled", labelHi: "निरस्त", count: stats.cancelled },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                  activeTab === tab.key
                    ? "bg-navy-900 text-white shadow-xs"
                    : "text-text-secondary hover:bg-surface-secondary"
                }`}
              >
                <span>{language === "hi" ? tab.labelHi : tab.labelEn}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                    activeTab === tab.key ? "bg-white/20 text-white" : "bg-slate-100 text-text-muted"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          {/* Search, Status Dropdown, and Sort Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
            {/* Search Input */}
            <div className="sm:col-span-6 relative">
              <Search className="h-4 w-4 text-text-muted absolute left-3 top-3" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t(
                  "Search by reference (e.g. KC-89214) or service...",
                  "रेफरेंस कोड अथवा सेवा नाम से खोजें..."
                )}
                className="w-full rounded-xl border border-border bg-surface-secondary/50 pl-9 pr-3.5 py-2 text-xs text-navy-900 focus:outline-none focus:border-navy-900 focus:bg-white"
              />
            </div>

            {/* Status Dropdown */}
            <div className="sm:col-span-3">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full rounded-xl border border-border bg-surface-secondary/50 px-3 py-2 text-xs text-navy-900 focus:outline-none focus:border-navy-900"
              >
                <option value="ALL">{t("All Statuses", "सभी स्थितियाँ")}</option>
                <option value="REQUESTED">{t("Requested", "अनुरोध प्राप्त")}</option>
                <option value="PROVIDER_ASSIGNED">{t("Provider Assigned", "कारीगर असाइन")}</option>
                <option value="QUOTATION_SUBMITTED">{t("Quotation Pending", "कोटेशन प्रतीक्षारत")}</option>
                <option value="ON_THE_WAY">{t("On The Way", "रास्ते में")}</option>
                <option value="IN_PROGRESS">{t("In Progress", "कार्य प्रगति पर")}</option>
                <option value="COMPLETED">{t("Completed", "पूर्ण हुआ")}</option>
                <option value="CANCELLED">{t("Cancelled", "निरस्त")}</option>
              </select>
            </div>

            {/* Sort Dropdown */}
            <div className="sm:col-span-3">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="w-full rounded-xl border border-border bg-surface-secondary/50 px-3 py-2 text-xs text-navy-900 focus:outline-none focus:border-navy-900"
              >
                <option value="NEWEST">{t("Newest First", "नवीनतम पहले")}</option>
                <option value="OLDEST">{t("Oldest First", "पुरातन पहले")}</option>
              </select>
            </div>
          </div>
        </div>

        {/* Bookings List Cards */}
        <div className="space-y-4">
          {filteredBookings.length === 0 ? (
            /* Professional Empty State */
            <div className="rounded-2xl border border-dashed border-border bg-white p-12 text-center space-y-4 shadow-subtle">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-surface-secondary text-text-muted">
                <FileText className="h-7 w-7" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-navy-900">
                  {searchQuery.trim()
                    ? t("No Matching Bookings Found", "खोज अनुसार कोई बुकिंग नहीं मिली")
                    : activeTab === "ACTIVE"
                    ? t("No Active Bookings", "कोई चालू बुकिंग नहीं है")
                    : activeTab === "COMPLETED"
                    ? t("No Completed Bookings Yet", "कोई पूर्ण बुकिंग नहीं है")
                    : activeTab === "CANCELLED"
                    ? t("No Cancelled Bookings", "कोई निरस्त बुकिंग नहीं है")
                    : t("No Bookings Found", "कोई बुकिंग नहीं मिली")}
                </h3>
                <p className="text-xs text-text-secondary max-w-sm mx-auto leading-relaxed">
                  {searchQuery.trim()
                    ? t(
                        "Try searching with a different booking reference or service title.",
                        "कृपया कोई अन्य कोड या सेवा नाम दर्ज कर पुनः प्रयास करें।"
                      )
                    : t(
                        "Book Lucknow verified plumbers, electricians, master mistris, and home maintenance pros.",
                        "लखनऊ के सत्यापित प्लंबर, इलेक्ट्रीशियन, राजमिस्त्री अथवा होम रिपेयर सेवा बुक करें।"
                      )}
                </p>
              </div>

              <div className="pt-2">
                <Link href="/services">
                  <Button variant="accent" size="sm" className="font-bold rounded-xl gap-1">
                    <span>{t("Browse Services Catalogue", "सेवाएं देखें")}</span>
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </Link>
              </div>
            </div>
          ) : (
            filteredBookings.map((bkg) => {
              const statusMeta = getStatusConfig(bkg.status);
              const isQuote = bkg.pricingType === "QUOTE";
              const isDaily = bkg.pricingType === "DAILY_WAGE";
              const targetRef = bkg.bookingReference || bkg.bookingCode || bkg.id;

              return (
                <div
                  key={bkg.id}
                  className="rounded-2xl border border-border bg-white p-5 sm:p-6 shadow-subtle hover:shadow-card transition-all space-y-4"
                >
                  {/* Top Bar: Code, Status Badge, Booking Date */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 pb-3">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs sm:text-sm font-extrabold text-navy-900 tracking-wider">
                        {targetRef}
                      </span>
                      <Badge variant={statusMeta.badgeVariant} size="sm">
                        {language === "hi" ? statusMeta.labelHi : statusMeta.labelEn}
                      </Badge>
                      {bkg.quotation && bkg.quotation.status === "PENDING_APPROVAL" && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                          {t("Quote Action Required", "कोटेशन निर्णय शेष")}
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] text-text-muted">
                      {t("Booked on: ", "दर्ज तिथि: ")}
                      <span className="font-medium text-navy-900">
                        {bkg.createdAt
                          ? formatDate(bkg.createdAt)
                          : bkg.scheduledDate}
                      </span>
                    </div>
                  </div>

                  {/* Main Info Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                    {/* Left: Service & Appointment */}
                    <div className="md:col-span-8 space-y-2">
                      <div>
                        {bkg.category && (
                          <span className="text-[10px] font-bold uppercase tracking-wider text-text-muted block">
                            {bkg.category}
                          </span>
                        )}
                        <h3 className="text-base font-bold text-navy-900">
                          {language === "hi" && bkg.serviceNameHi
                            ? bkg.serviceNameHi
                            : bkg.serviceName}
                        </h3>
                      </div>

                      {/* Appointment & Locality info */}
                      <div className="flex flex-wrap items-center gap-y-1 gap-x-4 text-xs text-text-secondary">
                        <span className="flex items-center gap-1.5">
                          <Calendar className="h-3.5 w-3.5 text-accent shrink-0" />
                          <span className="font-semibold text-navy-900">{bkg.scheduledDate}</span>
                        </span>
                        <span className="flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5 text-accent shrink-0" />
                          <span>{bkg.scheduledTimeSlot}</span>
                        </span>
                        <span className="flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-text-muted shrink-0" />
                          <span>
                            {bkg.address.area || "Gomti Nagar"}, {bkg.address.city || "Lucknow"}
                          </span>
                        </span>
                      </div>

                      {/* Provider Snippet or Awaiting Badge */}
                      {bkg.providerName ? (
                        <div className="inline-flex items-center gap-2 rounded-xl bg-surface-secondary px-3 py-1.5 text-xs border border-border">
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          <span className="font-medium text-navy-900">
                            {t("Pro: ", "कारीगर: ")}
                            <strong>{bkg.providerName}</strong>
                          </span>
                          <span className="text-amber-600 font-bold text-[11px]">
                            ★ {bkg.providerRating || "4.8"}
                          </span>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5 text-[11px] text-text-muted bg-amber-50/70 border border-amber-200/80 px-2.5 py-1 rounded-lg">
                          <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
                          <span>{t("Awaiting technician assignment in Lucknow", "लखनऊ में कारीगर आवंटन शेष")}</span>
                        </div>
                      )}
                    </div>

                    {/* Right: Pricing & Details Link */}
                    <div className="md:col-span-4 flex flex-col sm:items-end justify-between gap-3 pt-3 md:pt-0 border-t md:border-t-0 border-border/80">
                      <div className="text-left sm:text-right">
                        <div className="flex items-center sm:justify-end gap-1.5">
                          <span className="text-[10px] text-text-muted uppercase font-bold">
                            {isQuote
                              ? t("Pricing: Inspection", "दर: निरीक्षण उपरांत")
                              : isDaily
                              ? t("Pricing: Daily Shift", "दर: दैनिक शिफ्ट")
                              : t("Standard Fare", "मानक शुल्क")}
                          </span>
                        </div>
                        <div className="text-lg font-black text-navy-900">
                          {isQuote && (!bkg.quotation || bkg.quotation.status !== "APPROVED") ? (
                            <span className="text-sm font-bold text-accent">
                              {t("Quote On Inspection", "निरीक्षण उपरांत तय")}
                            </span>
                          ) : (
                            formatCurrency(bkg.totalAmount)
                          )}
                        </div>
                        <span className="text-[10px] text-text-muted block">
                          {bkg.paymentStatus === "PAID"
                            ? t("✓ Paid", "✓ भुगतान पूर्ण")
                            : t("Pay after service", "कार्य उपरांत भुगतान")}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <Link href={`/bookings/${targetRef}`} className="w-full sm:w-auto">
                          <Button
                            variant="default"
                            size="sm"
                            className="w-full font-bold text-xs h-9 justify-center rounded-xl gap-1"
                          >
                            <span>{t("View Details", "विवरण देखें")}</span>
                            <ChevronRight className="h-3.5 w-3.5" />
                          </Button>
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
