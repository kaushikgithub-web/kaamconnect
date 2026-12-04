"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  BellRing,
  Wrench,
  CheckCircle2,
  Wallet,
  Star,
  User,
  Power,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/common/Logo";

export const ProviderNav: React.FC = () => {
  const pathname = usePathname();
  const { t } = useLanguage();

  const links = [
    { href: "/provider/dashboard", labelEn: "Home", labelHi: "डैशबोर्ड", icon: LayoutDashboard },
    { href: "/provider/jobs/requests", labelEn: "New Leads", labelHi: "नये काम", icon: BellRing, badge: "1" },
    { href: "/provider/jobs/active", labelEn: "Active", labelHi: "चालू काम", icon: Wrench },
    { href: "/provider/earnings", labelEn: "Earnings", labelHi: "कमाई", icon: Wallet },
    { href: "/provider/profile", labelEn: "Profile", labelHi: "प्रोफाइल", icon: User },
  ];

  return (
    <nav className="sticky top-18 z-30 w-full border-b border-orange-200/80 bg-orange-50/95 backdrop-blur-md px-4 py-2">
      <div className="mx-auto flex max-w-7xl items-center justify-between">
        {/* Portal Tag */}
        <div className="flex items-center gap-2">
          <Logo variant="mark" size="sm" href="/provider/dashboard" />
          <span className="text-xs font-black text-brand-900">
            {t("Partner App", "कारीगर पार्टनर पोर्टल")}
          </span>
        </div>

        {/* Horizontal Navigation Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {links.map((item) => {
            const isActive = pathname === item.href;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "relative flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition shrink-0",
                  isActive
                    ? "bg-brand-600 text-white shadow-sm"
                    : "text-slate-700 hover:bg-orange-100"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t(item.labelEn, item.labelHi)}</span>
                {item.badge && (
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-red-600 text-[9px] font-black text-white animate-pulse">
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
};
