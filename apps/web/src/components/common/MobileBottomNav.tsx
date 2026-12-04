"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Grid, CalendarCheck2, Briefcase, User } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";

export const MobileBottomNav: React.FC = () => {
  const pathname = usePathname();
  const { t } = useLanguage();
  const { isLoggedIn } = useAuth();

  // If in admin dashboard, keep mobile screen space for admin controls
  if (pathname.startsWith("/admin")) {
    return null;
  }

  const navItems = [
    {
      labelEn: "Home",
      labelHi: "होम",
      href: "/",
      icon: Home,
    },
    {
      labelEn: "Services",
      labelHi: "सेवाएं",
      href: "/services",
      icon: Grid,
    },
    {
      labelEn: "Bookings",
      labelHi: "बुकिंग",
      href: "/bookings",
      icon: CalendarCheck2,
    },
    {
      labelEn: "Partner",
      labelHi: "कारीगर",
      href: "/provider/dashboard",
      icon: Briefcase,
    },
    {
      labelEn: isLoggedIn ? "Account" : "Login",
      labelHi: isLoggedIn ? "प्रोफाइल" : "लॉगिन",
      href: isLoggedIn ? "/profile" : "/login",
      icon: User,
    },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200/90 bg-white/95 backdrop-blur-md py-1.5 md:hidden shadow-floating">
      <div className="flex items-center justify-around">
        {navItems.map((item) => {
          const isActive =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(item.href);
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex flex-col items-center justify-center py-1 px-3 text-[10px] font-semibold transition-colors",
                isActive
                  ? "text-brand-600 scale-105"
                  : "text-slate-500 hover:text-slate-900"
              )}
            >
              <Icon
                className={cn(
                  "h-5 w-5 mb-0.5",
                  isActive ? "stroke-[2.5px] text-brand-600" : "stroke-2"
                )}
              />
              <span>{t(item.labelEn, item.labelHi)}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
};
