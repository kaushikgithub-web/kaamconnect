"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Calendar,
  Clock,
  MapPin,
  ShieldCheck,
  User,
  Phone,
  Upload,
  X,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ArrowLeft,
  Info,
  FileText,
  ChevronRight,
  Camera,
  Check,
  Award,
  KeyRound,
  Home,
  Briefcase,
  Plus,
  Pencil,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useLocation } from "@/context/LocationContext";
import { SERVICE_CATEGORIES, LUCKNOW_LOCALITIES, PRICING_CONFIG } from "@/lib/constants";
import { ALL_SERVICE_ITEMS } from "@/data/services";
import { ServiceItem, ServiceCategory, Booking, BookingAddress, PricingType, CustomerAddress, AddressLabel } from "@/types";
import { formatCurrency } from "@/lib/utils";
import { AddressCard } from "@/components/customer/AddressCard";
import {
  saveDemoBooking,
  getSavedAddress,
  saveSavedAddress,
  savePhotosToIndexedDB,
  getDemoAddresses,
  saveDemoAddress,
  getDemoProfile,
} from "@/lib/storage";
import { Button } from "@/components/ui/Button";

interface BookingWizardProps {
  initialServiceSlug?: string;
}

export const BookingWizard: React.FC<BookingWizardProps> = ({
  initialServiceSlug,
}) => {
  const router = useRouter();
  const { t, language } = useLanguage();
  const { selectedCity } = useLocation();

  // 1. Current Step: 1 to 6
  const [currentStep, setCurrentStep] = useState<number>(1);

  // 2. Selected Service State
  const [selectedService, setSelectedService] = useState<ServiceItem>(() => {
    if (initialServiceSlug) {
      const match = ALL_SERVICE_ITEMS.find(
        (s) => s.slug === initialServiceSlug || s.id === initialServiceSlug
      );
      if (match) return match;
    }
    return ALL_SERVICE_ITEMS[0];
  });

  const [isChangingService, setIsChangingService] = useState<boolean>(false);

  // 3. Step 2 State: Describe the Work
  const [problemTitle, setProblemTitle] = useState("");
  const [problemDescription, setProblemDescription] = useState("");
  const [additionalInstructions, setAdditionalInstructions] = useState("");
  const [photos, setPhotos] = useState<{ id: string; name: string; url: string; size: number }[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);

  // 4. Step 3 State: Appointment Preference & Time Slot Logic
  const now = new Date();
  const todayStr = now.toISOString().split("T")[0];
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = tomorrow.toISOString().split("T")[0];

  const dayAfter = new Date();
  dayAfter.setDate(dayAfter.getDate() + 2);
  const dayAfterStr = dayAfter.toISOString().split("T")[0];

  const currentHour = now.getHours();
  // All 4 slots for today are in the past once currentHour reaches 21:00 (9 PM)
  const areAllTodaySlotsPassed = currentHour >= 21;

  const [appointmentDate, setAppointmentDate] = useState<string>(() => {
    return areAllTodaySlotsPassed ? tomorrowStr : todayStr;
  });

  const TIME_SLOTS = [
    { id: "slot-1", label: "09:00 AM – 12:00 PM", period: "Morning (सुबह)", endHour: 12 },
    { id: "slot-2", label: "12:00 PM – 03:00 PM", period: "Afternoon (दोपहर)", endHour: 15 },
    { id: "slot-3", label: "03:00 PM – 06:00 PM", period: "Evening (शाम)", endHour: 18 },
    { id: "slot-4", label: "06:00 PM – 09:00 PM", period: "Night (रात)", endHour: 21 },
  ];

  // Helper: determine if a slot has passed when Today is selected
  const isSlotPassedForDate = (endHour: number, dateVal: string) => {
    if (dateVal !== todayStr) return false;
    return currentHour >= endHour;
  };

  const getFirstAvailableSlot = (dateVal: string) => {
    if (dateVal !== todayStr) return TIME_SLOTS[0].label;
    const available = TIME_SLOTS.find((s) => !isSlotPassedForDate(s.endHour, dateVal));
    return available ? available.label : TIME_SLOTS[0].label;
  };

  const [appointmentTime, setAppointmentTime] = useState<string>(() => {
    return getFirstAvailableSlot(areAllTodaySlotsPassed ? tomorrowStr : todayStr);
  });

  const handleDateChange = (newDate: string) => {
    setAppointmentDate(newDate);
    const selectedSlotObj = TIME_SLOTS.find((s) => s.label === appointmentTime);
    if (selectedSlotObj && isSlotPassedForDate(selectedSlotObj.endHour, newDate)) {
      setAppointmentTime(getFirstAvailableSlot(newDate));
    }
  };

  // 5. Step 4 State: Customer Info
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [alternatePhone, setAlternatePhone] = useState("");

  // 6. Step 5 State: Service Address & Saved Addresses Integration
  const [savedAddresses, setSavedAddresses] = useState<CustomerAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [isAddingNewAddress, setIsAddingNewAddress] = useState(false);
  const [newAddressLabel, setNewAddressLabel] = useState<AddressLabel>("Home");

  const [houseNo, setHouseNo] = useState("");
  const [street, setStreet] = useState("");
  const [area, setArea] = useState(LUCKNOW_LOCALITIES[0]?.name || "Gomti Nagar");
  const [landmark, setLandmark] = useState("");
  const [pincode, setPincode] = useState(LUCKNOW_LOCALITIES[0]?.pin || "226010");
  const [city, setCity] = useState("Lucknow");
  const [stateName, setStateName] = useState("Uttar Pradesh");
  const [saveAddressLocally, setSaveAddressLocally] = useState(true);

  // 7. Step 6 State: Agreement & Submitting Lock
  const [agreementChecked, setAgreementChecked] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);

  // Validation Error State
  const [stepErrors, setStepErrors] = useState<{ [key: string]: string }>({});

  // Helper to apply a saved address to the wizard form fields
  const applyAddressToForm = (addr: CustomerAddress) => {
    setSelectedAddressId(addr.id);
    setIsAddingNewAddress(false);
    setHouseNo(addr.houseNo);
    setStreet(addr.street);
    setArea(addr.area);
    setLandmark(addr.landmark || "");
    setPincode(addr.pincode);
    setCity(addr.city || "Lucknow");
    setStateName(addr.state || "Uttar Pradesh");
    // Clear any previous address errors
    setStepErrors((prev) => {
      const next = { ...prev };
      delete next.houseNo;
      delete next.street;
      delete next.area;
      delete next.pincode;
      delete next.city;
      delete next.state;
      return next;
    });
  };

  // Load saved addresses and profile on mount
  useEffect(() => {
    try {
      const profile = getDemoProfile();
      if (profile) {
        if (profile.fullName) setCustomerName(profile.fullName);
        if (profile.phone) setCustomerPhone(profile.phone);
      }
    } catch {
      // Safe fallback
    }

    const list = getDemoAddresses();
    setSavedAddresses(list);

    if (list.length > 0) {
      // Find default address or use first
      const defaultAddr = list.find((a) => a.isDefault) || list[0];
      applyAddressToForm(defaultAddr);
      setIsAddingNewAddress(false);
    } else {
      // Fallback to legacy single address if exists
      const saved = getSavedAddress();
      if (saved) {
        if (saved.houseNo) setHouseNo(saved.houseNo);
        if (saved.street) setStreet(saved.street);
        if (saved.area) setArea(saved.area);
        if (saved.landmark) setLandmark(saved.landmark);
        if (saved.pincode) setPincode(saved.pincode);
        if (saved.city) setCity(saved.city);
        if (saved.state) setStateName(saved.state);
      }
      setIsAddingNewAddress(true);
    }
  }, []);

  const category =
    SERVICE_CATEGORIES.find((c) => c.id === selectedService.categoryId) ||
    SERVICE_CATEGORIES[0];

  // Photo Upload Handler with client-side preview and strict combined size limit
  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setPhotoError(null);
    const files = e.target.files;
    if (!files || files.length === 0) return;

    if (photos.length + files.length > 4) {
      setPhotoError(t("You can upload a maximum of 4 photos.", "अधिकतम 4 फोटो अपलोड कर सकते हैं।"));
      return;
    }

    const validExtensions = ["image/jpeg", "image/png", "image/webp", "image/jpg"];
    const maxSingleFileBytes = 1.5 * 1024 * 1024; // 1.5 MB per photo
    const maxCombinedBytes = 3 * 1024 * 1024; // 3 MB total combined limit

    let currentTotal = photos.reduce((acc, p) => acc + (p.size || 0), 0);

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!validExtensions.includes(file.type.toLowerCase())) {
        setPhotoError(t("Only JPG, PNG and WEBP formats are accepted.", "केवल JPG, PNG एवं WEBP फोटो मान्य हैं।"));
        return;
      }
      if (file.size > maxSingleFileBytes) {
        setPhotoError(t(`File "${file.name}" exceeds the 1.5MB individual limit.`, `फ़ाइल "${file.name}" 1.5MB की सीमा से बड़ी है।`));
        return;
      }
      currentTotal += file.size;
      if (currentTotal > maxCombinedBytes) {
        setPhotoError(t("Combined upload size of all photos cannot exceed 3MB.", "सभी फोटो का कुल आकार 3MB से अधिक नहीं हो सकता।"));
        return;
      }
    }

    Array.from(files).forEach((file) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        if (event.target?.result) {
          setPhotos((prev) => [
            ...prev,
            {
              id: `photo-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              name: file.name,
              url: event.target!.result as string,
              size: file.size,
            },
          ]);
        }
      };
      reader.readAsDataURL(file);
    });

    // Reset input
    e.target.value = "";
  };

  const removePhoto = (id: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
  };

  // Step Validation
  const validateStep = (stepNumber: number): boolean => {
    const errors: { [key: string]: string } = {};

    if (stepNumber === 1) {
      if (!selectedService) {
        errors.service = t("Please select a service", "कृपया कोई सेवा चुनें");
      }
    } else if (stepNumber === 2) {
      if (!problemTitle.trim()) {
        errors.problemTitle = t(
          "Please specify the problem summary (e.g. Tap leaking continuously)",
          "कृपया समस्या का संक्षिप्त विवरण दें (जैसे नल से पानी टपक रहा है)"
        );
      }
      if (!problemDescription.trim() || problemDescription.trim().length < 10) {
        errors.problemDescription = t(
          "Please describe the work in at least 10 characters",
          "कृपया कार्य का विवरण कम से कम 10 अक्षरों में लिखें"
        );
      }
    } else if (stepNumber === 3) {
      if (!appointmentDate) {
        errors.appointmentDate = t("Please select a preferred date", "कृपया तारीख चुनें");
      } else if (appointmentDate < todayStr) {
        errors.appointmentDate = t(
          "Past dates cannot be selected. Please pick today or a future date.",
          "पिछली तारीख नहीं चुनी जा सकती। कृपया आज या आगे की तारीख चुनें।"
        );
      }
      if (!appointmentTime) {
        errors.appointmentTime = t("Please select a time slot", "कृपया समय स्लॉट चुनें");
      } else {
        const slotObj = TIME_SLOTS.find((s) => s.label === appointmentTime);
        if (slotObj && isSlotPassedForDate(slotObj.endHour, appointmentDate)) {
          errors.appointmentTime = t(
            "The selected time slot has already passed for today. Please select an upcoming slot or choose tomorrow.",
            "यह समय स्लॉट आज के लिए समाप्त हो चुका है। कृपया अगला स्लॉट या कल चुनें।"
          );
        }
      }
    } else if (stepNumber === 4) {
      if (!customerName.trim() || customerName.trim().length < 2) {
        errors.customerName = t("Please enter your full name", "कृपया अपना पूरा नाम दर्ज करें");
      }
      const indianPhoneRegex = /^[6-9]\d{9}$/;
      const cleanedPhone = customerPhone.replace(/[\s-+]/g, "").slice(-10);
      if (!indianPhoneRegex.test(cleanedPhone)) {
        errors.customerPhone = t(
          "Please enter a valid 10-digit Indian mobile number",
          "कृपया 10 अंकों का वैध भारतीय मोबाइल नंबर दर्ज करें"
        );
      }
      if (alternatePhone.trim()) {
        const cleanedAlt = alternatePhone.replace(/[\s-+]/g, "").slice(-10);
        if (!indianPhoneRegex.test(cleanedAlt)) {
          errors.alternatePhone = t(
            "Alternate mobile number must be 10 digits",
            "वैकल्पिक मोबाइल नंबर 10 अंकों का होना चाहिए"
          );
        }
      }
    } else if (stepNumber === 5) {
      if (!houseNo.trim()) {
        errors.houseNo = t("House / Flat number is required", "मकान / फ्लैट नंबर आवश्यक है");
      }
      if (!street.trim()) {
        errors.street = t("Street / Road is required", "सड़क / मार्ग का नाम आवश्यक है");
      }
      if (!area.trim()) {
        errors.area = t("Locality / Area is required", "इलाका / क्षेत्र आवश्यक है");
      }
      const pincodeRegex = /^\d{6}$/;
      if (!pincodeRegex.test(pincode.trim())) {
        errors.pincode = t("Please enter a valid 6-digit PIN code", "कृपया 6 अंकों का वैध पिन कोड दर्ज करें");
      }
    }

    setStepErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleNext = () => {
    if (validateStep(currentStep)) {
      setCurrentStep((prev) => Math.min(prev + 1, 6));
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleBack = () => {
    setCurrentStep((prev) => Math.max(prev - 1, 1));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Final Submission with duplicate prevention & IndexedDB photo storage
  const handleSubmitBooking = async () => {
    if (!agreementChecked || isSubmitting || hasSubmitted) return;

    setIsSubmitting(true);
    setHasSubmitted(true);

    const bookingReference = `KC-LKO-${Math.floor(10000 + Math.random() * 90000)}`;
    const fullLine1 = `${houseNo.trim()}, ${street.trim()}`;

    // 1. Save uploaded photos to IndexedDB (preventing LocalStorage 5MB quota bloat)
    if (photos.length > 0) {
      try {
        await savePhotosToIndexedDB(bookingReference, photos);
      } catch {
        // Fallback memory store already holds photos
      }
    }

    // 2. Demo Platform Fee from centralized config
    const demoFee = PRICING_CONFIG.DEMO_PLATFORM_FEE;

    const newBooking: Booking = {
      id: `bkg-${Date.now()}`,
      bookingCode: bookingReference,
      bookingReference: bookingReference,
      customerId: "cust-demo",
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      alternatePhone: alternatePhone.trim() || undefined,
      serviceId: selectedService.id,
      serviceName: selectedService.nameEn,
      serviceNameHi: selectedService.nameHi,
      category: category.nameEn,
      categorySlug: category.slug,
      problemDescription: `${problemTitle.trim()} — ${problemDescription.trim()}`,
      additionalInstructions: additionalInstructions.trim() || undefined,
      // Store lightweight filenames; binaries are in IndexedDB
      photos: photos.map((p) => p.name),
      appointmentDate: appointmentDate,
      appointmentTime: appointmentTime,
      scheduledDate: appointmentDate,
      scheduledTimeSlot: appointmentTime,
      address: {
        houseNo: houseNo.trim(),
        street: street.trim(),
        line1: fullLine1,
        area: area.trim(),
        landmark: landmark.trim() || undefined,
        pincode: pincode.trim(),
        city: city.trim() || "Lucknow",
        state: stateName.trim() || "Uttar Pradesh",
      },
      pricingType: selectedService.pricingType,
      estimatedPrice: selectedService.price,
      baseAmount: selectedService.price,
      platformFee: demoFee,
      totalAmount: selectedService.price > 0 ? selectedService.price + demoFee : 0,
      status: "REQUESTED",
      paymentStatus: "PENDING",
      createdAt: new Date().toISOString(),
    };

    // Save locally
    saveDemoBooking(newBooking);

    if (saveAddressLocally) {
      saveSavedAddress(newBooking.address);
      if (isAddingNewAddress) {
        saveDemoAddress({
          label: newAddressLabel,
          recipientName: customerName.trim() || "Dr. Rajeshwar Saxena",
          recipientPhone: customerPhone.replace(/\D/g, "") || "9811122334",
          houseNo: houseNo.trim(),
          street: street.trim(),
          area: area.trim(),
          landmark: landmark.trim() || undefined,
          city: city.trim() || "Lucknow",
          state: stateName.trim() || "Uttar Pradesh",
          pincode: pincode.trim(),
          isDefault: savedAddresses.length === 0,
        });
      }
    }

    setTimeout(() => {
      // Secure URL: only pass the opaque reference ID, never customer contact or photo data
      router.push(`/book/confirmation?ref=${bookingReference}`);
    }, 500);
  };

  const stepsList = [
    { number: 1, title: t("Service", "सेवा") },
    { number: 2, title: t("Problem", "समस्या") },
    { number: 3, title: t("Time", "समय") },
    { number: 4, title: t("Contact", "संपर्क") },
    { number: 5, title: t("Address", "पता") },
    { number: 6, title: t("Review", "समीक्षा") },
  ];

  return (
    <div className="min-h-screen bg-surface-secondary py-8 sm:py-12">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-6 sm:space-y-8">
        {/* Breadcrumb Navigation */}
        <nav className="flex items-center gap-1.5 text-xs text-text-muted">
          <Link href="/" className="hover:text-navy-900 transition">
            Home
          </Link>
          <ChevronRight className="h-3 w-3" />
          <Link href="/services" className="hover:text-navy-900 transition">
            {t("Services", "सेवाएं")}
          </Link>
          <ChevronRight className="h-3 w-3" />
          <span className="font-semibold text-navy-900">
            {t("Customer Booking", "सेवा बुकिंग")}
          </span>
        </nav>

        {/* Page Header */}
        <div className="space-y-1">
          <span className="text-xs font-bold uppercase tracking-wider text-accent">
            {t("STEP-BY-STEP SERVICE BOOKING", "चरणबद्ध सेवा बुकिंग")}
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-navy-900 tracking-tight">
            {t("Book a Verified Home Specialist", "सत्यापित कुशल कारीगर बुक करें")}
          </h1>
          <p className="text-xs sm:text-sm text-text-secondary">
            {t(
              "Schedule your appointment with transparent pricing. Zero advance payment required.",
              "पारदर्शी दरों के साथ अपनी बुकिंग दर्ज करें। कार्य पूर्ण होने से पूर्व कोई भुगतान नहीं।"
            )}
          </p>
        </div>

        {/* Multi-Step Progress Indicator */}
        <div className="rounded-xl border border-border bg-white p-4 sm:p-5 shadow-2xs">
          <div className="grid grid-cols-6 gap-2">
            {stepsList.map((step) => {
              const isPassed = step.number < currentStep;
              const isCurrent = step.number === currentStep;
              return (
                <div key={step.number} className="flex flex-col items-center text-center">
                  <div
                    className={`flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full text-xs font-bold transition ${isPassed
                      ? "bg-navy-900 text-white"
                      : isCurrent
                        ? "border-2 border-accent bg-orange-50 text-accent font-extrabold shadow-sm"
                        : "border border-border bg-surface-secondary text-text-muted"
                      }`}
                  >
                    {isPassed ? <Check className="h-4 w-4" /> : step.number}
                  </div>
                  <span
                    className={`mt-1.5 text-[10px] sm:text-xs font-medium truncate max-w-full ${isCurrent
                      ? "text-accent font-bold"
                      : isPassed
                        ? "text-navy-900 font-semibold"
                        : "text-text-muted"
                      }`}
                  >
                    {step.title}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Main Two-Column Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column: Current Step Form */}
          <div className="lg:col-span-8 space-y-6">
            <div className="rounded-2xl border border-border bg-white p-6 sm:p-8 shadow-subtle space-y-6">
              {/* STEP 1: SERVICE DETAILS */}
              {currentStep === 1 && (
                <div className="space-y-6">
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <div>
                      <h2 className="text-lg font-bold text-navy-900">
                        {t("Step 1: Confirm Selected Service", "चरण 1: चयनित सेवा की पुष्टि")}
                      </h2>
                      <p className="text-xs text-text-muted">
                        {t("Review your trade service and pricing terms", "सेवा का विवरण एवं दर प्रकार जांचें")}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setIsChangingService(!isChangingService)}
                      className="text-xs font-bold text-accent hover:underline"
                    >
                      {isChangingService
                        ? t("Keep Current", "यही रखें")
                        : t("Change Service", "सेवा बदलें")}
                    </button>
                  </div>

                  {/* Service Selector if changing */}
                  {isChangingService && (
                    <div className="rounded-xl border border-border bg-surface-secondary p-4 space-y-3 animate-in fade-in">
                      <span className="text-xs font-bold text-navy-900 block">
                        {t("Pick Another Service from Catalog:", "सूची से दूसरी सेवा चुनें:")}
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto">
                        {ALL_SERVICE_ITEMS.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setSelectedService(item);
                              setIsChangingService(false);
                            }}
                            className={`p-2.5 rounded-lg border text-left text-xs transition ${selectedService.id === item.id
                              ? "border-navy-900 bg-navy-900 text-white font-bold"
                              : "border-border bg-white text-navy-900 hover:bg-slate-100"
                              }`}
                          >
                            <div className="font-semibold truncate">
                              {language === "hi" ? item.nameHi : item.nameEn}
                            </div>
                            <div className="text-[10px] opacity-75">
                              {item.pricingType === "QUOTE"
                                ? t("Quote after inspection", "निरीक्षण उपरांत तय")
                                : `${formatCurrency(item.price)}/${item.unit}`}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Active Service Card */}
                  <div className="rounded-xl border border-border bg-surface-secondary p-5 space-y-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <span className="text-[11px] font-semibold text-navy-800 bg-white px-2 py-0.5 rounded border border-border">
                          {language === "hi" ? category.nameHi : category.nameEn}
                        </span>
                        <h3 className="text-base sm:text-lg font-bold text-navy-900 mt-1.5">
                          {language === "hi" ? selectedService.nameHi : selectedService.nameEn}
                        </h3>
                        <p className="text-xs text-text-secondary mt-1">
                          {selectedService.description}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-[10px] font-bold text-accent uppercase tracking-wider block">
                          {t("Demo Rate", "डेमो दर")}
                        </span>
                        <div className="text-lg sm:text-xl font-extrabold text-navy-900">
                          {selectedService.pricingType === "QUOTE" ? (
                            <span className="text-xs font-bold text-navy-800">
                              {t("Price after inspection", "निरीक्षण उपरांत तय")}
                            </span>
                          ) : (
                            <>
                              {formatCurrency(selectedService.price)}
                              <span className="text-[10px] text-text-muted font-normal ml-0.5">
                                /{selectedService.unit}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Inclusions */}
                    {selectedService.included && selectedService.included.length > 0 && (
                      <div className="pt-3 border-t border-border/80">
                        <span className="text-[11px] font-bold text-navy-900 block mb-1.5">
                          {t("Included in Standard Scope:", "मानक कार्य में शामिल:")}
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs text-text-secondary">
                          {selectedService.included.map((inc, i) => (
                            <div key={i} className="flex items-center gap-1.5">
                              <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                              <span className="truncate">{inc}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* STEP 2: DESCRIBE THE WORK */}
              {currentStep === 2 && (
                <div className="space-y-6">
                  <div className="border-b border-border pb-3">
                    <h2 className="text-lg font-bold text-navy-900">
                      {t("Step 2: Describe the Problem", "चरण 2: समस्या का विवरण दें")}
                    </h2>
                    <p className="text-xs text-text-muted">
                      {t("Help our specialist understand your issue before visiting", "विजिट से पहले कारीगर को आवश्यक जानकारी दें")}
                    </p>
                  </div>

                  {/* Problem Summary Input */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-navy-900 flex items-center justify-between">
                      <span>{t("Problem Summary", "समस्या का शीर्षक")} *</span>
                      <span className="text-[11px] text-text-muted font-normal">
                        {t("e.g. Tap leaking continuously under kitchen sink", "जैसे: सिंक के नीचे नल से लगातार पानी बह रहा है")}
                      </span>
                    </label>
                    <input
                      type="text"
                      value={problemTitle}
                      onChange={(e) => setProblemTitle(e.target.value)}
                      placeholder={t("Brief headline of the issue...", "समस्या का संक्षिप्त विवरण...")}
                      className={`w-full rounded-lg border px-3.5 py-2.5 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none ${stepErrors.problemTitle
                        ? "border-red-500 bg-red-50/30"
                        : "border-border bg-white focus:border-navy-900"
                        }`}
                    />
                    {stepErrors.problemTitle && (
                      <p className="text-[11px] text-red-600 flex items-center gap-1">
                        <AlertCircle className="h-3 w-3" />
                        <span>{stepErrors.problemTitle}</span>
                      </p>
                    )}
                  </div>

                  {/* Detailed Description */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-navy-900">
                      {t("Detailed Description", "विस्तृत विवरण")} *
                    </label>
                    <textarea
                      rows={3}
                      value={problemDescription}
                      onChange={(e) => setProblemDescription(e.target.value)}
                      placeholder={t(
                        "Mention relevant details: height of ceiling, pipe type, brand of appliance, or any past repairs...",
                        "प्रासंगिक जानकारी लिखें: छत की ऊंचाई, पाइप का प्रकार, उपकरण का ब्रांड अथवा पिछला रिपेयर..."
                      )}
                      className={`w-full rounded-lg border p-3 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none ${stepErrors.problemDescription
                        ? "border-red-500 bg-red-50/30"
                        : "border-border bg-white focus:border-navy-900"
                        }`}
                    />
                    {stepErrors.problemDescription && (
                      <p className="text-[11px] text-red-600 flex items-center gap-1">
                        <AlertCircle className="h-3 w-3" />
                        <span>{stepErrors.problemDescription}</span>
                      </p>
                    )}
                  </div>

                  {/* Additional Instructions */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-navy-900">
                      {t("Optional Instructions (Access, Pets, Parking)", "अतिरिक्त निर्देश (पहुंच, सुरक्षा)")}
                    </label>
                    <input
                      type="text"
                      value={additionalInstructions}
                      onChange={(e) => setAdditionalInstructions(e.target.value)}
                      placeholder={t("e.g. Ring the doorbell twice, ladder available at home", "जैसे: घंटी दो बार बजाएं, सीढ़ी घर पर उपलब्ध है")}
                      className="w-full rounded-lg border border-border bg-white px-3.5 py-2 text-xs text-navy-900 placeholder:text-text-muted focus:outline-none focus:border-navy-900"
                    />
                  </div>

                  {/* Photo Upload Area */}
                  <div className="space-y-3 pt-2">
                    <label className="text-xs font-bold text-navy-900 flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <Camera className="h-4 w-4 text-accent" />
                        <span>{t("Upload Work Photos (Optional, up to 5)", "फोटो अपलोड करें (वैकल्पिक, अधिकतम 5)")}</span>
                      </span>
                      <span className="text-[11px] text-text-muted">JPG, PNG, WEBP (Max 5MB)</span>
                    </label>

                    {/* Explainer Notice */}
                    <div className="rounded-lg bg-surface-secondary border border-border p-3 text-xs text-text-secondary flex items-start gap-2">
                      <Info className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                      <p className="text-[11px] leading-relaxed">
                        {t(
                          "Uploading photos of the damaged tap, switchboard, wall, or area helps the pro carry matching spare parts and tools, preventing unnecessary return trips.",
                          "समस्याग्रस्त हिस्से की फोटो जोड़ने से कारीगर सही स्पेयर पार्ट्स और टूल्स लेकर आएगा, जिससे आपका समय बचेगा।"
                        )}
                      </p>
                    </div>

                    {photoError && (
                      <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-1.5">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{photoError}</span>
                      </div>
                    )}

                    {/* Upload Drop Area */}
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex h-24 w-28 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-border bg-surface-secondary/60 hover:bg-slate-100 hover:border-slate-400 transition text-center p-2">
                        <Upload className="h-5 w-5 text-text-muted mb-1" />
                        <span className="text-[11px] font-semibold text-navy-900">{t("Add Photos", "फोटो जोड़ें")}</span>
                        <span className="text-[9px] text-text-muted">{photos.length}/4 added</span>
                        <input
                          type="file"
                          multiple
                          accept="image/jpeg,image/png,image/webp,image/jpg"
                          onChange={handlePhotoUpload}
                          disabled={photos.length >= 4}
                          className="hidden"
                        />
                      </label>

                      {/* Photo Previews */}
                      {photos.map((photo) => (
                        <div
                          key={photo.id}
                          className="relative h-24 w-24 rounded-xl overflow-hidden border border-border bg-slate-100 group shadow-2xs"
                        >
                          <img
                            src={photo.url}
                            alt={photo.name}
                            className="h-full w-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => removePhoto(photo.id)}
                            className="absolute top-1 right-1 h-5 w-5 rounded-full bg-navy-950/80 text-white flex items-center justify-center hover:bg-red-600 transition"
                            title="Remove photo"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 3: APPOINTMENT PREFERENCE */}
              {currentStep === 3 && (
                <div className="space-y-6">
                  <div className="border-b border-border pb-3">
                    <h2 className="text-lg font-bold text-navy-900">
                      {t("Step 3: Appointment Preference", "चरण 3: समय और तारीख का चयन")}
                    </h2>
                    <p className="text-xs text-text-muted">
                      {t("Select when you would like the technician to visit", "कारीगर के आने का पसंदीदा समय चुनें")}
                    </p>
                  </div>

                  {/* Date Selection */}
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-navy-900">
                      {t("Preferred Date", "पसंदीदा तारीख")} *
                    </label>

                    {/* Quick Date Pills */}
                    <div className="grid grid-cols-3 gap-2 mb-2">
                      {[
                        {
                          labelEn: areAllTodaySlotsPassed ? "Today (Over)" : "Today",
                          labelHi: areAllTodaySlotsPassed ? "आज (समाप्त)" : "आज",
                          value: todayStr,
                          disabled: areAllTodaySlotsPassed,
                        },
                        { labelEn: "Tomorrow", labelHi: "कल", value: tomorrowStr, disabled: false },
                        { labelEn: "Day After", labelHi: "परसों", value: dayAfterStr, disabled: false },
                      ].map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          disabled={item.disabled}
                          onClick={() => handleDateChange(item.value)}
                          className={`rounded-lg p-2.5 text-center border text-xs font-semibold transition ${item.disabled
                            ? "opacity-50 cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                            : appointmentDate === item.value
                              ? "border-navy-900 bg-navy-900 text-white font-bold"
                              : "border-border bg-surface-secondary text-navy-900 hover:bg-slate-200/70"
                            }`}
                        >
                          <div>{language === "hi" ? item.labelHi : item.labelEn}</div>
                          <div className={`text-[10px] ${appointmentDate === item.value ? "text-slate-200" : "text-text-muted"}`}>
                            {item.value}
                          </div>
                        </button>
                      ))}
                    </div>

                    {/* Custom Date Input */}
                    <div className="relative">
                      <input
                        type="date"
                        min={todayStr}
                        value={appointmentDate}
                        onChange={(e) => handleDateChange(e.target.value)}
                        className="w-full rounded-lg border border-border bg-white px-3.5 py-2 text-xs sm:text-sm text-navy-900 focus:outline-none focus:border-navy-900"
                      />
                    </div>
                  </div>

                  {/* If today and all slots are passed */}
                  {appointmentDate === todayStr && areAllTodaySlotsPassed && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold block">
                          {t("All appointment slots for today have completed", "आज के सभी स्लॉट समाप्त हो चुके हैं")}
                        </span>
                        <p className="text-[11px] text-amber-800 mt-0.5 leading-relaxed">
                          {t(
                            "Please choose Tomorrow or a future date to schedule your technician visit.",
                            "तकनीशियन विजिट तय करने हेतु कृपया कल अथवा आगामी तारीख चुनें।"
                          )}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Time Slot Selection */}
                  <div className="space-y-2 pt-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-navy-900">
                        {t("Preferred Time Window", "पसंदीदा समय विंडो")} *
                      </label>
                      {appointmentDate === todayStr && (
                        <span className="text-[10px] text-text-muted">
                          {t("Past slots for today are disabled", "आज के बीते स्लॉट निष्क्रिय हैं")}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {TIME_SLOTS.map((slot) => {
                        const isSelected = appointmentTime === slot.label;
                        const isPassed = isSlotPassedForDate(slot.endHour, appointmentDate);
                        return (
                          <button
                            key={slot.id}
                            type="button"
                            disabled={isPassed}
                            onClick={() => !isPassed && setAppointmentTime(slot.label)}
                            className={`p-3 rounded-xl border text-left transition flex items-center justify-between ${isPassed
                              ? "border-slate-200 bg-slate-100/70 text-slate-400 opacity-60 cursor-not-allowed"
                              : isSelected
                                ? "border-navy-900 bg-navy-900 text-white"
                                : "border-border bg-white hover:bg-surface-secondary text-navy-900"
                              }`}
                          >
                            <div>
                              <div className="flex items-center gap-2">
                                <span className={`text-xs font-bold ${isPassed ? "line-through text-slate-400" : ""}`}>
                                  {slot.label}
                                </span>
                                {isPassed && (
                                  <span className="text-[9px] font-semibold bg-red-100 text-red-700 px-1.5 py-0.5 rounded border border-red-200">
                                    {t("Passed for today", "समय समाप्त")}
                                  </span>
                                )}
                              </div>
                              <div className={`text-[10px] ${isSelected && !isPassed ? "text-slate-200" : "text-text-muted"}`}>
                                {slot.period}
                              </div>
                            </div>
                            <div
                              className={`h-4 w-4 rounded-full border flex items-center justify-center ${isPassed
                                ? "border-slate-300 bg-slate-200"
                                : isSelected
                                  ? "border-accent bg-accent text-white"
                                  : "border-border bg-white"
                                }`}
                            >
                              {isSelected && !isPassed && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Scheduling Note */}
                  <div className="rounded-lg bg-surface-secondary border border-border p-3 text-xs text-text-secondary flex items-start gap-2">
                    <Info className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                    <p className="text-[11px] leading-relaxed">
                      {t(
                        "Time slot selected is a customer preference for dispatch coordination. A verified professional will call to confirm before heading to your property.",
                        "यह समय स्लॉट आपकी सुविधा हेतु है। रवानगी से पूर्व कारीगर आपको फोन कर पुष्टि करेगा।"
                      )}
                    </p>
                  </div>
                </div>
              )}

              {/* STEP 4: CUSTOMER INFORMATION */}
              {currentStep === 4 && (
                <div className="space-y-6">
                  <div className="border-b border-border pb-3">
                    <h2 className="text-lg font-bold text-navy-900">
                      {t("Step 4: Customer Details", "चरण 4: ग्राहक संपर्क विवरण")}
                    </h2>
                    <p className="text-xs text-text-muted">
                      {t("We will send your OTP and booking updates to this number", "इस नंबर पर बुकिंग अपडेट और OTP भेजा जाएगा")}
                    </p>
                  </div>

                  {/* Full Name */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-navy-900">
                      {t("Full Name", "पूरा नाम")} *
                    </label>
                    <div className="relative">
                      <User className="absolute left-3 top-2.5 h-4 w-4 text-text-muted" />
                      <input
                        type="text"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder={t("e.g. Ramesh Chandra Verma", "जैसे: रमेश चंद्र वर्मा")}
                        className={`w-full rounded-lg border pl-9 pr-3.5 py-2 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none ${stepErrors.customerName
                          ? "border-red-500 bg-red-50/30"
                          : "border-border bg-white focus:border-navy-900"
                          }`}
                      />
                    </div>
                    {stepErrors.customerName && (
                      <p className="text-[11px] text-red-600 flex items-center gap-1">
                        <AlertCircle className="h-3 w-3" />
                        <span>{stepErrors.customerName}</span>
                      </p>
                    )}
                  </div>

                  {/* Mobile Number */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-navy-900 flex items-center justify-between">
                      <span>{t("Mobile Number", "मोबाइल नंबर")} *</span>
                      <span className="text-[11px] text-text-muted">10 digits Indian mobile</span>
                    </label>
                    <div className="relative flex items-center">
                      <span className="absolute left-3 text-xs font-semibold text-navy-900 border-r border-border pr-2">
                        +91
                      </span>
                      <input
                        type="tel"
                        maxLength={10}
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, ""))}
                        placeholder="9876543210"
                        className={`w-full rounded-lg border pl-14 pr-3.5 py-2 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none ${stepErrors.customerPhone
                          ? "border-red-500 bg-red-50/30"
                          : "border-border bg-white focus:border-navy-900"
                          }`}
                      />
                    </div>
                    {stepErrors.customerPhone && (
                      <p className="text-[11px] text-red-600 flex items-center gap-1">
                        <AlertCircle className="h-3 w-3" />
                        <span>{stepErrors.customerPhone}</span>
                      </p>
                    )}
                  </div>

                  {/* Alternate Phone */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-navy-900">
                      {t("Alternate Mobile Number (Optional)", "वैकल्पिक मोबाइल नंबर (वैकल्पिक)")}
                    </label>
                    <div className="relative flex items-center">
                      <span className="absolute left-3 text-xs font-semibold text-text-muted border-r border-border pr-2">
                        +91
                      </span>
                      <input
                        type="tel"
                        maxLength={10}
                        value={alternatePhone}
                        onChange={(e) => setAlternatePhone(e.target.value.replace(/\D/g, ""))}
                        placeholder="9811122233"
                        className="w-full rounded-lg border border-border bg-white pl-14 pr-3.5 py-2 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none focus:border-navy-900"
                      />
                    </div>
                    {stepErrors.alternatePhone && (
                      <p className="text-[11px] text-red-600 flex items-center gap-1">
                        <AlertCircle className="h-3 w-3" />
                        <span>{stepErrors.alternatePhone}</span>
                      </p>
                    )}
                  </div>

                  {/* Notice about Demo auth */}
                  <div className="rounded-lg bg-surface-secondary border border-border p-3 text-xs text-text-secondary">
                    <p className="text-[11px] leading-relaxed">
                      {t(
                        "Demo Note: Real OTP SMS dispatch is simulated for this frontend preview. No live verification charges or SMS will be triggered.",
                        "डेमो सूचना: यह फ्रंटएंड डेमो है, इसलिए लाइव एसएमएस ओटीपी सिम्युलेटेड है।"
                      )}
                    </p>
                  </div>
                </div>
              )}

              {/* STEP 5: SERVICE ADDRESS */}
              {currentStep === 5 && (
                <div className="space-y-6">
                  <div className="border-b border-border pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold text-navy-900">
                        {t("Step 5: Service Address", "चरण 5: सेवा का पता")}
                      </h2>
                      <p className="text-xs text-text-muted">
                        {t("Specify where in Lucknow the technician should report", "लखनऊ में वह पता जहां कारीगर को उपस्थित होना है")}
                      </p>
                    </div>

                    {/* Switch between saved addresses and new address if saved addresses exist */}
                    {savedAddresses.length > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          if (isAddingNewAddress) {
                            const defaultAddr =
                              savedAddresses.find((a) => a.id === selectedAddressId) ||
                              savedAddresses[0];
                            applyAddressToForm(defaultAddr);
                          } else {
                            setIsAddingNewAddress(true);
                            setSelectedAddressId(null);
                            setHouseNo("");
                            setStreet("");
                            setLandmark("");
                          }
                        }}
                        className="text-xs font-semibold rounded-xl gap-1 shrink-0"
                      >
                        {isAddingNewAddress ? (
                          <span>{t("Use Saved Address", "सुरक्षित पता चुनें")}</span>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" />
                            <span>{t("Add / Enter New Address", "नया पता जोड़ें")}</span>
                          </>
                        )}
                      </Button>
                    )}
                  </div>

                  {/* Mode A: Select from Saved Addresses */}
                  {savedAddresses.length > 0 && !isAddingNewAddress ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-navy-900">
                          {t("Select from Your Saved Addresses", "अपने सुरक्षित पतों में से चुनें")} *
                        </label>
                        <Link
                          href="/customer/addresses"
                          target="_blank"
                          className="text-[11px] font-semibold text-accent hover:underline flex items-center gap-1"
                        >
                          <Pencil className="h-3 w-3" />
                          <span>{t("Manage Addresses", "पते प्रबंधित करें")}</span>
                        </Link>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {savedAddresses.map((addr) => (
                          <AddressCard
                            key={addr.id}
                            address={addr}
                            isSelectable
                            isSelected={selectedAddressId === addr.id}
                            onSelect={applyAddressToForm}
                          />
                        ))}
                      </div>

                      {/* Summary of currently selected address */}
                      {selectedAddressId && (
                        <div className="rounded-xl bg-surface-secondary border border-border p-3 text-xs text-text-secondary flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                          <div>
                            <span className="font-bold text-navy-900 block">
                              {t("Selected Service Location", "चयनित सेवा स्थान")}:
                            </span>
                            <span>
                              {houseNo}, {street}, {area}
                              {landmark ? ` (Near ${landmark})` : ""} — {city}, {stateName} ({pincode})
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    /* Mode B: Add New / Custom Address Form */
                    <div className="space-y-4">
                      {/* Address Label Selector */}
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-navy-900 block">
                          {t("Address Label", "पते का प्रकार")}
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                          {(
                            [
                              { id: "Home", labelEn: "Home", labelHi: "घर", icon: Home },
                              { id: "Work", labelEn: "Work", labelHi: "कार्यस्थल", icon: Briefcase },
                              { id: "Other", labelEn: "Other", labelHi: "अन्य", icon: MapPin },
                            ] as const
                          ).map((item) => {
                            const Icon = item.icon;
                            const isSelected = newAddressLabel === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => setNewAddressLabel(item.id)}
                                className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-bold transition ${isSelected
                                  ? "border-navy-900 bg-navy-900 text-white"
                                  : "border-border bg-surface-secondary text-text-secondary hover:bg-slate-100"
                                  }`}
                              >
                                <Icon className="h-3.5 w-3.5" />
                                <span>{t(item.labelEn, item.labelHi)}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {/* House / Flat No */}
                        <div className="space-y-1.5">
                          <label className="text-xs font-bold text-navy-900">
                            {t("House / Flat / Plot No.", "मकान / फ्लैट नंबर")} *
                          </label>
                          <input
                            type="text"
                            value={houseNo}
                            onChange={(e) => setHouseNo(e.target.value)}
                            placeholder={t("e.g. Flat 302, Tower B / House 45", "जैसे: फ्लैट 302 / मकान 45")}
                            className={`w-full rounded-lg border px-3 py-2 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none ${stepErrors.houseNo
                              ? "border-red-500 bg-red-50/30"
                              : "border-border bg-white focus:border-navy-900"
                              }`}
                          />
                          {stepErrors.houseNo && (
                            <p className="text-[11px] text-red-600">{stepErrors.houseNo}</p>
                          )}
                        </div>

                        {/* Street / Road */}
                        <div className="space-y-1.5">
                          <label className="text-xs font-bold text-navy-900">
                            {t("Street / Road Name", "गली / सड़क का नाम")} *
                          </label>
                          <input
                            type="text"
                            value={street}
                            onChange={(e) => setStreet(e.target.value)}
                            placeholder={t("e.g. Sector 4 Main Road, Vipul Khand", "जैसे: मेन रोड, विपुल खंड")}
                            className={`w-full rounded-lg border px-3 py-2 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none ${stepErrors.street
                              ? "border-red-500 bg-red-50/30"
                              : "border-border bg-white focus:border-navy-900"
                              }`}
                          />
                          {stepErrors.street && (
                            <p className="text-[11px] text-red-600">{stepErrors.street}</p>
                          )}
                        </div>
                      </div>

                      {/* Locality Quick Selector */}
                      <div className="space-y-1.5">
                        <label className="text-xs font-bold text-navy-900 flex items-center justify-between">
                          <span>{t("Locality / Area", "इलाका / कॉलोनी")} *</span>
                          <span className="text-[11px] text-text-muted">{t("Lucknow Hub", "लखनऊ हब")}</span>
                        </label>
                        <input
                          type="text"
                          value={area}
                          onChange={(e) => setArea(e.target.value)}
                          placeholder={t("e.g. Gomti Nagar, Indira Nagar, Hazratganj", "जैसे: गोमती नगर, इंदिरा नगर")}
                          className={`w-full rounded-lg border px-3 py-2 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none ${stepErrors.area
                            ? "border-red-500 bg-red-50/30"
                            : "border-border bg-white focus:border-navy-900"
                            }`}
                        />
                        {/* Quick locality chips */}
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {LUCKNOW_LOCALITIES.slice(0, 6).map((loc) => (
                            <button
                              key={loc.pin}
                              type="button"
                              onClick={() => {
                                setArea(loc.name);
                                setPincode(loc.pin);
                              }}
                              className={`rounded px-2 py-0.5 text-[11px] border transition ${area === loc.name
                                ? "bg-navy-900 text-white font-semibold border-navy-900"
                                : "bg-surface-secondary text-text-secondary hover:bg-slate-200 border-border"
                                }`}
                            >
                              {loc.name} ({loc.pin})
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        {/* Landmark */}
                        <div className="space-y-1.5 sm:col-span-2">
                          <label className="text-xs font-bold text-navy-900">
                            {t("Nearby Landmark (Optional)", "नजदीकी लैंडमार्क (वैकल्पिक)")}
                          </label>
                          <input
                            type="text"
                            value={landmark}
                            onChange={(e) => setLandmark(e.target.value)}
                            placeholder={t("e.g. Near City Mall / Opposite CMS School", "जैसे: सिटी मॉल के पास")}
                            className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none focus:border-navy-900"
                          />
                        </div>

                        {/* PIN Code */}
                        <div className="space-y-1.5">
                          <label className="text-xs font-bold text-navy-900">
                            {t("PIN Code", "पिन कोड")} *
                          </label>
                          <input
                            type="text"
                            maxLength={6}
                            value={pincode}
                            onChange={(e) => setPincode(e.target.value.replace(/\D/g, ""))}
                            placeholder="226010"
                            className={`w-full rounded-lg border px-3 py-2 text-xs sm:text-sm text-navy-900 placeholder:text-text-muted focus:outline-none ${stepErrors.pincode
                              ? "border-red-500 bg-red-50/30"
                              : "border-border bg-white focus:border-navy-900"
                              }`}
                          />
                          {stepErrors.pincode && (
                            <p className="text-[11px] text-red-600">{stepErrors.pincode}</p>
                          )}
                        </div>
                      </div>

                      {/* City & State */}
                      <div className="grid grid-cols-2 gap-4 text-xs">
                        <div className="space-y-1">
                          <label className="text-text-muted block text-[10px] font-bold">
                            {t("City", "शहर")} *
                          </label>
                          <input
                            type="text"
                            value={city}
                            onChange={(e) => setCity(e.target.value)}
                            className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs font-medium text-navy-900 focus:outline-none focus:border-navy-900"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-text-muted block text-[10px] font-bold">
                            {t("State", "राज्य")} *
                          </label>
                          <input
                            type="text"
                            value={stateName}
                            onChange={(e) => setStateName(e.target.value)}
                            className="w-full rounded-lg border border-border bg-white px-3 py-2 text-xs font-medium text-navy-900 focus:outline-none focus:border-navy-900"
                          />
                        </div>
                      </div>

                      {/* Save Address locally checkbox */}
                      <div className="pt-2">
                        <label className="flex items-center gap-2 cursor-pointer text-xs text-navy-900 select-none">
                          <input
                            type="checkbox"
                            checked={saveAddressLocally}
                            onChange={(e) => setSaveAddressLocally(e.target.checked)}
                            className="h-4 w-4 rounded border-border text-navy-900 focus:ring-0"
                          />
                          <span>{t("Save this address to my saved addresses for future bookings", "इस पते को भविष्य के बुकिंग हेतु सुरक्षित पतों में सहेजें")}</span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 6: REVIEW BOOKING */}
              {currentStep === 6 && (
                <div className="space-y-6">
                  <div className="border-b border-border pb-3">
                    <h2 className="text-lg font-bold text-navy-900">
                      {t("Step 6: Review Your Booking", "चरण 6: बुकिंग विवरण की समीक्षा")}
                    </h2>
                    <p className="text-xs text-text-muted">
                      {t("Please verify all details before submitting your request", "कृपया अनुरोध भेजने से पहले सभी विवरण जांचें")}
                    </p>
                  </div>

                  {/* Summary Review Cards */}
                  <div className="space-y-4 text-xs">
                    {/* 1. Service & Category */}
                    <div className="p-4 rounded-xl bg-surface-secondary border border-border space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase tracking-wider text-text-muted text-[10px]">
                          {t("Selected Service", "चयनित सेवा")}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCurrentStep(1)}
                          className="text-accent font-bold hover:underline"
                        >
                          {t("Edit", "बदलें")}
                        </button>
                      </div>
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-sm font-bold text-navy-900">
                            {language === "hi" ? selectedService.nameHi : selectedService.nameEn}
                          </h4>
                          <span className="text-text-muted">
                            {language === "hi" ? category.nameHi : category.nameEn} • {selectedService.estimatedDuration}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-sm font-extrabold text-navy-900">
                            {selectedService.pricingType === "QUOTE"
                              ? t("Inspection Quote", "निरीक्षण उपरांत")
                              : formatCurrency(selectedService.price)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* 2. Problem Description & Photos */}
                    <div className="p-4 rounded-xl bg-surface-secondary border border-border space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase tracking-wider text-text-muted text-[10px]">
                          {t("Work Description", "समस्या का विवरण")}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCurrentStep(2)}
                          className="text-accent font-bold hover:underline"
                        >
                          {t("Edit", "बदलें")}
                        </button>
                      </div>
                      <div className="font-semibold text-navy-900">{problemTitle}</div>
                      <p className="text-text-secondary leading-relaxed">{problemDescription}</p>
                      {additionalInstructions && (
                        <p className="text-text-muted text-[11px] italic">
                          &ldquo;{additionalInstructions}&rdquo;
                        </p>
                      )}
                      {photos.length > 0 && (
                        <div className="pt-2 flex items-center gap-2">
                          <span className="text-[11px] text-text-muted font-medium">
                            {photos.length} {t("Photos Attached:", "फोटो संलग्न:")}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {photos.map((p) => (
                              <img
                                key={p.id}
                                src={p.url}
                                alt="Problem"
                                className="h-9 w-9 rounded-lg object-cover border border-border"
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 3. Appointment Slot */}
                    <div className="p-4 rounded-xl bg-surface-secondary border border-border space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase tracking-wider text-text-muted text-[10px]">
                          {t("Appointment Preference", "पसंदीदा समय")}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCurrentStep(3)}
                          className="text-accent font-bold hover:underline"
                        >
                          {t("Edit", "बदलें")}
                        </button>
                      </div>
                      <div className="flex items-center gap-4 text-xs font-semibold text-navy-900">
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 text-accent" />
                          <span>{appointmentDate}</span>
                        </span>
                        <span>•</span>
                        <span className="flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-accent" />
                          <span>{appointmentTime}</span>
                        </span>
                      </div>
                    </div>

                    {/* 4. Customer & Address */}
                    <div className="p-4 rounded-xl bg-surface-secondary border border-border space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase tracking-wider text-text-muted text-[10px]">
                          {t("Contact & Location", "संपर्क एवं सेवा का पता")}
                        </span>
                        <button
                          type="button"
                          onClick={() => setCurrentStep(4)}
                          className="text-accent font-bold hover:underline"
                        >
                          {t("Edit", "बदलें")}
                        </button>
                      </div>
                      <div className="font-bold text-navy-900">{customerName} (+91 {customerPhone})</div>
                      <div className="text-text-secondary leading-relaxed flex items-start gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-accent shrink-0 mt-0.5" />
                        <span>
                          {houseNo}, {street}, {area}, {landmark ? `Near ${landmark}, ` : ""}
                          {city}, Uttar Pradesh — {pincode}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Pricing Clarity Notice */}
                  {selectedService.pricingType === "QUOTE" ? (
                    <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
                      <span className="font-bold block mb-0.5">
                        {t("Inspection-Based Service", "निरीक्षण आधारित सेवा")}
                      </span>
                      <p className="text-[11px] leading-relaxed">
                        {t(
                          "Final price will be shared after on-site inspection and customer approval. Zero commitment required.",
                          "अंतिम कोटेशन स्थल पर निरीक्षण के बाद आपकी सहमति से तय होगा। असहमति पर कोई बाध्यता नहीं।"
                        )}
                      </p>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      <span className="font-bold block mb-0.5">
                        {t("Demonstration Pricing Notice", "डेमो दर सूचना")}
                      </span>
                      <p className="text-[11px] leading-relaxed">
                        {t(
                          "This is a demonstration price preview. No actual credit card or advance payment is charged.",
                          "यह डेमो दर है। कार्य समाप्ति पर संतुष्टि उपरांत ही वास्तविक भुगतान मान्य होगा।"
                        )}
                      </p>
                    </div>
                  )}

                  {/* Agreement Checkbox */}
                  <div className="pt-2">
                    <label className="flex items-start gap-2.5 cursor-pointer text-xs text-navy-900 select-none">
                      <input
                        type="checkbox"
                        checked={agreementChecked}
                        onChange={(e) => setAgreementChecked(e.target.checked)}
                        className="h-4 w-4 rounded border-border text-navy-900 focus:ring-0 mt-0.5"
                      />
                      <span className="leading-relaxed">
                        {t(
                          "I confirm that the information provided above is correct, and I agree to KaamConnect's transparent service and OTP verification policies.",
                          "मैं पुष्टि करता हूं कि ऊपर दी गई जानकारी सही है और मैं कामकनेक्ट के सेवा नियमों से सहमत हूं।"
                        )}
                      </span>
                    </label>
                  </div>
                </div>
              )}

              {/* Step Navigation Buttons */}
              <div className="pt-4 border-t border-border flex items-center justify-between gap-3">
                {currentStep > 1 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleBack}
                    className="text-xs font-bold gap-1"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>{t("Back", "पीछे")}</span>
                  </Button>
                ) : (
                  <Link href="/services">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-xs text-text-muted hover:text-navy-900"
                    >
                      {t("Cancel Booking", "रद्द करें")}
                    </Button>
                  </Link>
                )}

                {currentStep < 6 ? (
                  <Button
                    type="button"
                    variant="accent"
                    size="md"
                    onClick={handleNext}
                    className="text-xs sm:text-sm font-bold px-6 h-10 gap-1.5"
                  >
                    <span>{t("Continue", "आगे बढ़ें")}</span>
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="accent"
                    size="md"
                    disabled={!agreementChecked || isSubmitting || hasSubmitted}
                    onClick={handleSubmitBooking}
                    className="text-xs sm:text-sm font-bold px-8 h-10 gap-1.5 disabled:opacity-50"
                  >
                    <span>
                      {isSubmitting
                        ? t("Submitting Request...", "अनुरोध दर्ज हो रहा है...")
                        : t("Submit Demo Booking", "डेमो बुकिंग दर्ज करें")}
                    </span>
                    <CheckCircle2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Sticky Summary & Trust Badge */}
          <div className="lg:col-span-4 sticky top-24 space-y-4">
            <div className="rounded-2xl border border-border bg-white p-5 sm:p-6 shadow-subtle space-y-4">
              <span className="text-xs font-bold uppercase tracking-wider text-text-muted block">
                {t("BOOKING SUMMARY", "बुकिंग सारांश")}
              </span>

              {/* Service details */}
              <div className="space-y-1 pb-3 border-b border-border">
                <div className="text-xs text-text-muted">
                  {language === "hi" ? category.nameHi : category.nameEn}
                </div>
                <h3 className="text-sm font-bold text-navy-900">
                  {language === "hi" ? selectedService.nameHi : selectedService.nameEn}
                </h3>
              </div>

              {/* Price Preview */}
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between text-text-secondary">
                  <span>{t("Service Base Rate", "मानक सेवा दर")}</span>
                  <span className="font-bold text-navy-900">
                    {selectedService.pricingType === "QUOTE"
                      ? t("Inspection Quote", "निरीक्षण उपरांत")
                      : formatCurrency(selectedService.price)}
                  </span>
                </div>

                <div className="flex items-center justify-between text-text-secondary">
                  <span>{t("Platform Protection Fee (Demo)", "सुरक्षा शुल्क (डेमो)")}</span>
                  <span className="font-semibold text-navy-900">
                    {selectedService.pricingType === "QUOTE" ? "₹0" : `₹${PRICING_CONFIG.DEMO_PLATFORM_FEE}`}
                  </span>
                </div>
                <p className="text-[10px] text-text-muted italic">
                  {t(PRICING_CONFIG.DISCLAIMER_EN, PRICING_CONFIG.DISCLAIMER_HI)}
                </p>

                <div className="pt-2 border-t border-border flex items-center justify-between text-sm font-extrabold text-navy-900">
                  <span>{t("Estimated Total (Demo)", "कुल अनुमानित राशि")}</span>
                  <span className="text-accent">
                    {selectedService.pricingType === "QUOTE"
                      ? t("On Inspection", "निरीक्षण उपरांत")
                      : formatCurrency(selectedService.price + PRICING_CONFIG.DEMO_PLATFORM_FEE)}
                  </span>
                </div>
              </div>

              {/* Appointment Snippet if set */}
              {appointmentDate && (
                <div className="pt-2 border-t border-border/80 text-xs space-y-1">
                  <div className="text-text-muted">{t("Appointment Slot:", "तारीख व समय:")}</div>
                  <div className="font-semibold text-navy-900">
                    {appointmentDate} • {appointmentTime}
                  </div>
                </div>
              )}

              {/* Trust Badges */}
              <div className="pt-3 border-t border-border space-y-2 text-xs text-text-secondary">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-success shrink-0" />
                  <span>{t("Verified Identity & Skills", "पहचान व कौशल सत्यापित")}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Award className="h-4 w-4 text-blue-600 shrink-0" />
                  <span>{t("7-Day Quality Re-service Warranty", "7-दिन की री-सर्विस वारंटी")}</span>
                </div>
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-accent shrink-0" />
                  <span>{t("Two-Step Verification Protocol (Simulated)", "दोहरी सत्यापन प्रणाली (सिम्युलेटेड)")}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

