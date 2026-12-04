"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  MapPin,
  Plus,
  ArrowLeft,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  Home,
  User,
  Shield,
  Loader2,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Button } from "@/components/ui/Button";
import { AddressCard } from "@/components/customer/AddressCard";
import { AddressForm } from "@/components/customer/AddressForm";
import {
  getDemoAddresses,
  saveDemoAddress,
  deleteDemoAddress,
  setDefaultAddress,
} from "@/lib/storage";
import { ProtectedCustomerView } from "@/components/customer/ProtectedCustomerView";
import type { CustomerAddress } from "@/types";

export default function CustomerAddressesPage() {
  const { t } = useLanguage();

  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Form mode: null = list, "new" = add, or CustomerAddress = edit
  const [editingAddress, setEditingAddress] = useState<CustomerAddress | "new" | null>(
    null
  );
  const [isSaving, setIsSaving] = useState(false);

  // Delete modal state
  const [addressToDelete, setAddressToDelete] = useState<CustomerAddress | null>(
    null
  );

  // Notification message
  const [notification, setNotification] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadAddresses = () => {
    const list = getDemoAddresses();
    setAddresses(list);
    setIsLoading(false);
  };

  useEffect(() => {
    loadAddresses();
  }, []);

  const showNotification = (type: "success" | "error", text: string) => {
    setNotification({ type, text });
    setTimeout(() => setNotification(null), 4000);
  };

  // Add / Edit submission
  const handleFormSubmit = (
    data: Omit<CustomerAddress, "id"> & { id?: string }
  ) => {
    setIsSaving(true);
    setTimeout(() => {
      try {
        const saved = saveDemoAddress(data);
        loadAddresses();
        setEditingAddress(null);
        setIsSaving(false);
        showNotification(
          "success",
          data.id
            ? t("Address updated successfully.", "पता सफलतापूर्वक अपडेट हो गया।")
            : t("New address added successfully.", "नया पता सफलतापूर्वक जोड़ दिया गया।")
        );
      } catch {
        setIsSaving(false);
        showNotification(
          "error",
          t("Failed to save address. Please try again.", "पता सहेजने में विफल। कृपया पुनः प्रयास करें।")
        );
      }
    }, 250);
  };

  // Delete handler
  const handleConfirmDelete = () => {
    if (!addressToDelete) return;
    const success = deleteDemoAddress(addressToDelete.id);
    if (success) {
      loadAddresses();
      showNotification(
        "success",
        t("Address deleted successfully.", "पता हटा दिया गया।")
      );
    } else {
      showNotification(
        "error",
        t("Could not delete address.", "पता हटाया नहीं जा सका।")
      );
    }
    setAddressToDelete(null);
  };

  // Set default handler
  const handleSetDefault = (addr: CustomerAddress) => {
    const success = setDefaultAddress(addr.id);
    if (success) {
      loadAddresses();
      showNotification(
        "success",
        t(
          `"${addr.label}" set as your default address.`,
          `"${addr.label}" को डिफ़ॉल्ट पता सेट किया गया।`
        )
      );
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-surface-secondary flex items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-text-muted" />
      </div>
    );
  }

  return (
    <ProtectedCustomerView
      pageTitle={t("Saved Delivery Addresses", "सुरक्षित सेवा पते")}
      pageDescription={t(
        "Please sign in with your registered mobile number to manage your delivery addresses.",
        "अपने सेवा पते देखने और प्रबंधित करने के लिए कृपया अपने पंजीकृत मोबाइल नंबर से लॉगिन करें।"
      )}
    >
      <div className="min-h-screen bg-surface-secondary pb-24 md:pb-12">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
        {/* Navigation Breadcrumb / Back button */}
        <div className="flex items-center justify-between">
          <Link
            href="/profile"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-text-secondary hover:text-navy-900 transition"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t("Back to Profile", "प्रोफाइल पर वापस")}</span>
          </Link>

          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
            <Shield className="h-3 w-3" />
            {t("Demo Address Book", "डेमो पता पुस्तिका")}
          </span>
        </div>

        {/* Page Title & Header Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-5">
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-black text-navy-950 tracking-tight flex items-center gap-2.5">
              <MapPin className="h-6 w-6 text-accent" />
              <span>{t("Saved Delivery Addresses", "सुरक्षित सेवा पते")}</span>
            </h1>
            <p className="text-xs sm:text-sm text-text-muted">
              {t(
                "Manage your saved addresses for fast and reliable technician bookings in Lucknow.",
                "लखनऊ में त्वरित कारीगर बुकिंग हेतु अपने सुरक्षित पतों का प्रबंधन करें।"
              )}
            </p>
          </div>

          {!editingAddress && (
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={() => setEditingAddress("new")}
              className="font-bold gap-1.5 rounded-xl shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>{t("Add New Address", "नया पता जोड़ें")}</span>
            </Button>
          )}
        </div>

        {/* Feedback notification banner */}
        {notification && (
          <div
            className={`flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-semibold animate-in fade-in slide-in-from-top-2 ${
              notification.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-red-50 border-red-200 text-red-700"
            }`}
          >
            {notification.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{notification.text}</span>
          </div>
        )}

        {/* Form View (Adding or Editing) */}
        {editingAddress && (
          <div className="animate-in fade-in slide-in-from-top-3 duration-200">
            <AddressForm
              initialData={editingAddress === "new" ? null : editingAddress}
              onSubmit={handleFormSubmit}
              onCancel={() => setEditingAddress(null)}
              isSubmitting={isSaving}
            />
          </div>
        )}

        {/* Address Cards List */}
        {!editingAddress && (
          <>
            {addresses.length === 0 ? (
              /* Empty State */
              <div className="rounded-3xl border border-dashed border-border bg-white p-12 text-center shadow-card space-y-4">
                <div className="mx-auto h-14 w-14 rounded-2xl bg-surface-secondary flex items-center justify-center text-text-muted">
                  <MapPin className="h-7 w-7 text-text-muted" />
                </div>
                <div className="max-w-sm mx-auto space-y-1.5">
                  <h3 className="text-base font-bold text-navy-950">
                    {t("No Saved Addresses Yet", "कोई सुरक्षित पता नहीं है")}
                  </h3>
                  <p className="text-xs text-text-muted leading-relaxed">
                    {t(
                      "Add your home or office address to save time during service bookings. Your addresses are stored locally on this device.",
                      "बुकिंग के समय सुविधा हेतु अपने घर या कार्यालय का पता जोड़ें। आपके पते इस डिवाइस पर स्थानीय रूप से सुरक्षित हैं।"
                    )}
                  </p>
                </div>
                <div className="pt-2">
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    onClick={() => setEditingAddress("new")}
                    className="font-bold gap-1.5 rounded-xl"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{t("Add Your First Address", "पहला पता जोड़ें")}</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs text-text-muted px-1">
                  <span>
                    {t(
                      `Showing ${addresses.length} saved ${
                        addresses.length === 1 ? "address" : "addresses"
                      }`,
                      `${addresses.length} सुरक्षित ${
                        addresses.length === 1 ? "पता" : "पते"
                      } उपलब्ध`
                    )}
                  </span>
                  <span>
                    {t("Default address is pre-selected for bookings", "डिफ़ॉल्ट पता बुकिंग के समय पहले से चयनित रहता है")}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {addresses.map((addr) => (
                    <AddressCard
                      key={addr.id}
                      address={addr}
                      onEdit={(a) => setEditingAddress(a)}
                      onDelete={(a) => setAddressToDelete(a)}
                      onSetDefault={handleSetDefault}
                    />
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* Demo Persistence Information */}
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-[11px] text-amber-800 leading-relaxed space-y-1">
          <p className="font-bold flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
            <span>{t("Demo Address Persistence", "डेमो पता स्थायित्व")}</span>
          </p>
          <p>
            {t(
              "Saved addresses are stored locally in your browser. Editing or deleting an address will not change past booking records, preserving your original service history snapshots.",
              "सुरक्षित पते आपके ब्राउज़र में स्थानीय रूप से सहेजे जाते हैं। पते को संपादित या हटाने से पुरानी बुकिंग के पते नहीं बदलते, जिससे आपकी पूर्व सेवा का विवरण सुरक्षित रहता है।"
            )}
          </p>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {addressToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/40 p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-elevated space-y-4 text-center">
            <div className="mx-auto h-12 w-12 rounded-full bg-red-100 flex items-center justify-center">
              <AlertTriangle className="h-6 w-6 text-red-600" />
            </div>
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-navy-950">
                {t("Delete This Address?", "क्या आप यह पता हटाना चाहते हैं?")}
              </h4>
              <p className="text-xs text-text-muted leading-relaxed">
                {t(
                  `Are you sure you want to remove "${addressToDelete.label}" (${addressToDelete.houseNo}, ${addressToDelete.street})? This action cannot be undone.`,
                  `क्या आप "${addressToDelete.label}" (${addressToDelete.houseNo}, ${addressToDelete.street}) हटाना चाहते हैं? यह क्रिया पूर्ववत नहीं की जा सकती।`
                )}
              </p>
              {addressToDelete.isDefault && addresses.length > 1 && (
                <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg p-2 font-medium">
                  {t(
                    "Note: This is currently your default address. Another remaining address will become your default.",
                    "नोट: यह वर्तमान में आपका डिफ़ॉल्ट पता है। अन्य बचा हुआ पता डिफ़ॉल्ट बन जाएगा।"
                  )}
                </p>
              )}
            </div>

            <div className="flex gap-2.5 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAddressToDelete(null)}
                className="flex-1 font-semibold rounded-xl"
              >
                {t("Cancel", "रद्द करें")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleConfirmDelete}
                className="flex-1 font-semibold rounded-xl"
              >
                {t("Delete", "हटाएं")}
              </Button>
            </div>
          </div>
        </div>
      )}
      </div>
    </ProtectedCustomerView>
  );
}
