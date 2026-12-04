"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Briefcase,
  ShieldCheck,
  Grid,
  CalendarCheck2,
  UserCheck,
  FileSpreadsheet,
  CreditCard,
  Percent,
  Wallet,
  AlertTriangle,
  Star,
  MapPin,
  TrendingUp,
  Settings,
  ChevronRight,
  Menu,
  X,
  ExternalLink,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/common/Logo";

export const AdminSidebar: React.FC = () => {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navSections = [
    {
      group: "Core Operations",
      items: [
        { href: "/admin", label: "Overview", icon: LayoutDashboard },
        { href: "/admin/bookings", label: "All Bookings", icon: CalendarCheck2, badge: "3" },
        { href: "/admin/assignments", label: "Provider Assignments", icon: UserCheck },
        { href: "/admin/quotations", label: "Quotations", icon: FileSpreadsheet },
      ],
    },
    {
      group: "Users & Verification",
      items: [
        { href: "/admin/verification", label: "KYC Verification", icon: ShieldCheck, badge: "2" },
        { href: "/admin/providers", label: "Service Providers", icon: Briefcase },
        { href: "/admin/customers", label: "Customers", icon: Users },
      ],
    },
    {
      group: "Catalog & Areas",
      items: [
        { href: "/admin/services", label: "Categories & Services", icon: Grid },
        { href: "/admin/service-areas", label: "Service Areas", icon: MapPin },
      ],
    },
    {
      group: "Financials & Revenue",
      items: [
        { href: "/admin/payments", label: "Payments", icon: CreditCard },
        { href: "/admin/commission", label: "Commission Settings", icon: Percent },
        { href: "/admin/settlements", label: "Settlements & Payouts", icon: Wallet },
      ],
    },
    {
      group: "Trust & Support",
      items: [
        { href: "/admin/complaints", label: "Complaints & Disputes", icon: AlertTriangle, badge: "1" },
        { href: "/admin/reviews", label: "Customer Reviews", icon: Star },
      ],
    },
    {
      group: "System & Insights",
      items: [
        { href: "/admin/analytics", label: "Business Analytics", icon: TrendingUp },
        { href: "/admin/settings", label: "Platform Settings", icon: Settings },
      ],
    },
  ];

  return (
    <>
      {/* Mobile Toggle Button */}
      <div className="lg:hidden sticky top-0 z-40 bg-navy-950 px-4 py-2.5 flex items-center justify-between text-white border-b border-navy-800">
        <div className="flex items-center gap-2">
          <div className="h-6 w-6 rounded bg-brand-500 flex items-center justify-center font-bold text-xs">
            K
          </div>
          <span className="font-bold text-xs">Admin Command Center</span>
        </div>
        <button
          onClick={() => setMobileOpen(!mobileOpen)}
          className="p-1 rounded text-slate-300 hover:text-white"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Sidebar Desktop & Mobile Drawer */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 w-64 border-r border-navy-800 bg-navy-950 text-slate-300 flex flex-col justify-between transition-transform duration-200 lg:static lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex-1 overflow-y-auto px-4 py-5 space-y-6">
          {/* Logo & Role Badge */}
          <div className="flex items-center justify-between border-b border-navy-800 pb-4">
            <Link href="/admin" className="flex items-center gap-2.5">
              <Logo variant="mark" size="md" href="" />
              <div>
                <span className="text-sm font-black text-white block leading-tight">
                  Kaam<span className="text-brand-500">Connection</span>
                </span>
                <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider">
                  Super Admin
                </span>
              </div>
            </Link>
          </div>

          {/* Nav Groups */}
          <div className="space-y-5">
            {navSections.map((sec) => (
              <div key={sec.group} className="space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-2 block">
                  {sec.group}
                </span>
                {sec.items.map((item) => {
                  const isActive =
                    item.href === "/admin"
                      ? pathname === "/admin"
                      : pathname === item.href || pathname.startsWith(item.href + "/");
                  const Icon = item.icon;

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        "flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-semibold transition",
                        isActive
                          ? "bg-brand-600 text-white shadow-sm"
                          : "text-slate-400 hover:bg-navy-900 hover:text-white"
                      )}
                    >
                      <div className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.label}</span>
                      </div>
                      {item.badge && (
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.2 text-[10px] font-black",
                            isActive ? "bg-white text-brand-700" : "bg-red-500 text-white"
                          )}
                        >
                          {item.badge}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {/* Footer shortcuts */}
        <div className="p-4 border-t border-navy-800 bg-navy-900/60 text-xs space-y-2">
          <Link
            href="/"
            target="_blank"
            className="flex items-center justify-between text-slate-400 hover:text-white transition"
          >
            <span>Customer Website</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
          <Link
            href="/provider/dashboard"
            target="_blank"
            className="flex items-center justify-between text-slate-400 hover:text-white transition"
          >
            <span>Provider Portal</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </aside>
    </>
  );
};
