import {
  Booking,
  BookingAddress,
  DemoComplaint,
  BookingStatus,
  CustomerProfile,
  CustomerAddress,
  DemoPaymentMethod,
} from "@/types";
import { SAMPLE_BOOKINGS } from "@/lib/constants";

const BOOKINGS_STORAGE_KEY = "kaamconnect_demo_bookings";
const SAVED_ADDRESS_KEY = "kaamconnect_saved_address";
const SAVED_ADDRESSES_KEY = "kaamconnect_saved_addresses";
const COMPLAINTS_STORAGE_KEY = "kaamconnect_demo_complaints";
const PROFILE_STORAGE_KEY = "kaamconnect_demo_profile";
const PROFILE_AVATAR_KEY = "kaamconnect_demo_avatar";
const PAYMENT_METHODS_STORAGE_KEY = "kaamconnect_demo_payment_methods";

// In-memory fallback if LocalStorage is unavailable, disabled, or quota exceeded
const memoryStore: Record<string, string> = {};

function safeLocalStorageGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    if (window.localStorage) {
      const val = window.localStorage.getItem(key);
      if (val !== null) return val;
    }
  } catch {
    // Storage access blocked or restricted (e.g. strict private browsing)
  }
  return memoryStore[key] || null;
}

function safeLocalStorageSet(key: string, value: string): boolean {
  // Always update memory store as safe fallback
  memoryStore[key] = value;
  if (typeof window === "undefined") return false;
  try {
    if (window.localStorage) {
      window.localStorage.setItem(key, value);
      return true;
    }
  } catch {
    // QuotaExceededError or security restriction; in-memory fallback is active
  }
  return false;
}

export function getDemoBookings(): Booking[] {
  if (typeof window === "undefined") {
    return SAMPLE_BOOKINGS;
  }
  try {
    const raw = safeLocalStorageGet(BOOKINGS_STORAGE_KEY);
    if (!raw) {
      // Initialize with sample bookings
      safeLocalStorageSet(BOOKINGS_STORAGE_KEY, JSON.stringify(SAMPLE_BOOKINGS));
      return SAMPLE_BOOKINGS;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : SAMPLE_BOOKINGS;
  } catch {
    return SAMPLE_BOOKINGS;
  }
}

export function saveDemoBooking(booking: Booking): void {
  if (typeof window === "undefined") return;
  try {
    const existing = getDemoBookings();
    // Strip heavy base64 data URLs from localStorage copy to avoid QuotaExceededError
    // Photos are stored separately in IndexedDB via savePhotosToIndexedDB()
    const sanitizedBooking: Booking = {
      ...booking,
      photos: (booking.photos || []).map((_, idx) => `idb://photo-${idx + 1}`),
    };
    const updated = [
      sanitizedBooking,
      ...existing.filter(
        (b) =>
          b.id !== booking.id &&
          b.bookingCode !== booking.bookingCode &&
          b.bookingReference !== booking.bookingReference
      ),
    ];
    safeLocalStorageSet(BOOKINGS_STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // Fail-safe handling ensures app does not crash
  }
}

export function getDemoBookingByReference(ref: string): Booking | undefined {
  if (!ref || typeof ref !== "string") return undefined;
  const cleanRef = ref.trim().toUpperCase();
  const bookings = getDemoBookings();
  return bookings.find(
    (b) =>
      (b.bookingReference && b.bookingReference.trim().toUpperCase() === cleanRef) ||
      (b.bookingCode && b.bookingCode.trim().toUpperCase() === cleanRef) ||
      (b.id && b.id.trim().toUpperCase() === cleanRef)
  );
}

export function saveSavedAddress(address: BookingAddress): void {
  if (typeof window === "undefined") return;
  try {
    safeLocalStorageSet(SAVED_ADDRESS_KEY, JSON.stringify(address));
    // Also sync into customer addresses list
    const existing = getDemoAddresses();
    const defaultAddr = existing.find((a) => a.isDefault);
    if (defaultAddr) {
      saveDemoAddress({
        ...defaultAddr,
        houseNo: address.houseNo || defaultAddr.houseNo,
        street: address.street || defaultAddr.street,
        area: address.area || defaultAddr.area,
        landmark: address.landmark,
        pincode: address.pincode || defaultAddr.pincode,
        city: address.city || defaultAddr.city,
        state: address.state || defaultAddr.state,
      });
    } else {
      saveDemoAddress({
        label: "Home",
        recipientName: "Dr. Rajeshwar Saxena",
        recipientPhone: "9811122334",
        houseNo: address.houseNo || "",
        street: address.street || "",
        area: address.area || "Gomti Nagar",
        landmark: address.landmark,
        city: address.city || "Lucknow",
        state: address.state || "Uttar Pradesh",
        pincode: address.pincode || "226010",
        isDefault: true,
      });
    }
  } catch {
    // Fail-safe handling
  }
}

export function getSavedAddress(): BookingAddress | null {
  if (typeof window === "undefined") return null;
  try {
    // Check modern addresses first
    const addresses = getDemoAddresses();
    const defaultAddr = addresses.find((a) => a.isDefault) || addresses[0];
    if (defaultAddr) {
      return {
        houseNo: defaultAddr.houseNo,
        street: defaultAddr.street,
        line1: `${defaultAddr.houseNo}, ${defaultAddr.street}`.trim(),
        area: defaultAddr.area,
        landmark: defaultAddr.landmark,
        pincode: defaultAddr.pincode,
        city: defaultAddr.city,
        state: defaultAddr.state,
      };
    }
    const raw = safeLocalStorageGet(SAVED_ADDRESS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function updateDemoBooking(refOrId: string, updates: Partial<Booking>): Booking | null {
  if (!refOrId) return null;
  const clean = refOrId.trim().toUpperCase();
  const existing = getDemoBookings();
  const targetIndex = existing.findIndex(
    (b) =>
      (b.bookingReference && b.bookingReference.trim().toUpperCase() === clean) ||
      (b.bookingCode && b.bookingCode.trim().toUpperCase() === clean) ||
      (b.id && b.id.trim().toUpperCase() === clean)
  );
  if (targetIndex === -1) return null;

  const updatedBooking: Booking = {
    ...existing[targetIndex],
    ...updates,
  };
  existing[targetIndex] = updatedBooking;
  safeLocalStorageSet(BOOKINGS_STORAGE_KEY, JSON.stringify(existing));
  return updatedBooking;
}

export function cancelDemoBooking(refOrId: string, reason: string, notes?: string): Booking | null {
  const current = getDemoBookingByReference(refOrId);
  if (!current) return null;

  // Rule: Do not allow cancellation if already completed, paid, or settled
  const terminalStatuses: BookingStatus[] = [
    "WORK_COMPLETED",
    "CUSTOMER_CONFIRMED",
    "PAID",
    "COMPLETED",
    "SETTLED",
  ];
  if (terminalStatuses.includes(current.status)) {
    return null;
  }

  const cancellationData = {
    reason,
    notes,
    cancelledAt: new Date().toISOString(),
    cancelledBy: "CUSTOMER" as const,
    refundStatus: "NOT_APPLICABLE" as const,
  };

  return updateDemoBooking(refOrId, {
    status: "CANCELLED",
    cancellation: cancellationData,
  });
}

export function saveQuotationDecision(
  refOrId: string,
  decision: "APPROVED" | "REJECTED"
): Booking | null {
  const current = getDemoBookingByReference(refOrId);
  if (!current || !current.quotation) return null;

  const updatedQuotation = {
    ...current.quotation,
    status: decision,
    decisionAt: new Date().toISOString(),
  };

  const newStatus: BookingStatus = decision === "APPROVED" ? "QUOTATION_APPROVED" : "CANCELLED";

  return updateDemoBooking(refOrId, {
    status: newStatus,
    quotation: updatedQuotation,
    totalAmount: decision === "APPROVED" ? current.quotation.totalAmount : current.totalAmount,
  });
}

export function saveDemoComplaint(complaint: DemoComplaint): void {
  try {
    const existing = getDemoComplaints();
    const updated = [complaint, ...existing.filter((c) => c.id !== complaint.id)];
    safeLocalStorageSet(COMPLAINTS_STORAGE_KEY, JSON.stringify(updated));

    // Also link to booking if exists
    const booking = getDemoBookingByReference(complaint.bookingReference);
    if (booking) {
      const existingComplaints = booking.complaints || [];
      updateDemoBooking(complaint.bookingReference, {
        status: "DISPUTED",
        complaints: [complaint, ...existingComplaints.filter((c) => c.id !== complaint.id)],
      });
    }
  } catch {
    // Fail-safe
  }
}

export function getDemoComplaints(bookingRefOrId?: string): DemoComplaint[] {
  try {
    const raw = safeLocalStorageGet(COMPLAINTS_STORAGE_KEY);
    const parsed: DemoComplaint[] = raw ? JSON.parse(raw) : [];
    if (!bookingRefOrId) return parsed;
    const clean = bookingRefOrId.trim().toUpperCase();
    return parsed.filter(
      (c) => c.bookingReference && c.bookingReference.trim().toUpperCase() === clean
    );
  } catch {
    return [];
  }
}

// -------------------------------------------------------------
// IndexedDB for Demo Photo Storage (Avoiding LocalStorage Bloat)
// -------------------------------------------------------------
export interface DemoBookingPhoto {
  id: string;
  name: string;
  url: string; // Base64 or ObjectURL
  size: number;
}

const DB_NAME = "KaamConnectDemoDB";
const DB_VERSION = 1;
const PHOTO_STORE = "booking_photos";

// In-memory cache for photos in case IndexedDB is blocked in private browsing
const memoryPhotoStore = new Map<string, DemoBookingPhoto[]>();

function openPhotoDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      return reject(new Error("IndexedDB unavailable"));
    }
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PHOTO_STORE)) {
          db.createObjectStore(PHOTO_STORE, { keyPath: "bookingRef" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Failed to open IndexedDB"));
    } catch (err) {
      reject(err);
    }
  });
}

export async function savePhotosToIndexedDB(
  bookingRef: string,
  photos: DemoBookingPhoto[]
): Promise<boolean> {
  if (!bookingRef) return false;
  // Always update memory store
  memoryPhotoStore.set(bookingRef, photos);

  if (typeof window === "undefined" || !window.indexedDB) {
    return true;
  }

  try {
    const db = await openPhotoDB();
    return new Promise((resolve) => {
      const tx = db.transaction(PHOTO_STORE, "readwrite");
      const store = tx.objectStore(PHOTO_STORE);
      const req = store.put({ bookingRef, photos, updatedAt: Date.now() });
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
    });
  } catch {
    // If IndexedDB fails (e.g. private browsing), memory store already holds photos
    return true;
  }
}

export async function getPhotosFromIndexedDB(
  bookingRef: string
): Promise<DemoBookingPhoto[]> {
  if (!bookingRef) return [];

  // Check memory store first
  if (memoryPhotoStore.has(bookingRef)) {
    return memoryPhotoStore.get(bookingRef) || [];
  }

  if (typeof window === "undefined" || !window.indexedDB) {
    return [];
  }

  try {
    const db = await openPhotoDB();
    return new Promise((resolve) => {
      const tx = db.transaction(PHOTO_STORE, "readonly");
      const store = tx.objectStore(PHOTO_STORE);
      const req = store.get(bookingRef);
      req.onsuccess = () => {
        const result = req.result;
        if (result && Array.isArray(result.photos)) {
          memoryPhotoStore.set(bookingRef, result.photos);
          resolve(result.photos);
        } else {
          resolve([]);
        }
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

// -------------------------------------------------------------
// Customer Profile (Demo Persistence)
// -------------------------------------------------------------

const DEFAULT_PROFILE: CustomerProfile = {
  id: "cust-1",
  fullName: "Dr. Rajeshwar Saxena",
  phone: "9811122334",
  email: "",
  preferredLanguage: "en",
  createdAt: "2026-10-15T10:30:00Z",
  updatedAt: "2026-10-15T10:30:00Z",
};

export function getDemoProfile(): CustomerProfile {
  if (typeof window === "undefined") return DEFAULT_PROFILE;
  try {
    const raw = safeLocalStorageGet(PROFILE_STORAGE_KEY);
    if (!raw) return DEFAULT_PROFILE;
    const parsed = JSON.parse(raw);
    // Validate required fields to guard against corrupted data
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.id === "string" &&
      typeof parsed.fullName === "string" &&
      typeof parsed.phone === "string"
    ) {
      return {
        ...DEFAULT_PROFILE,
        ...parsed,
      };
    }
    return DEFAULT_PROFILE;
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function saveDemoProfile(profile: Partial<CustomerProfile>): CustomerProfile {
  const current = getDemoProfile();
  const updated: CustomerProfile = {
    ...current,
    ...profile,
    updatedAt: new Date().toISOString(),
  };
  safeLocalStorageSet(PROFILE_STORAGE_KEY, JSON.stringify(updated));
  return updated;
}

export function getDemoAvatar(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return safeLocalStorageGet(PROFILE_AVATAR_KEY);
  } catch {
    return null;
  }
}

export function saveDemoAvatar(dataUrl: string | null): boolean {
  if (typeof window === "undefined") return false;
  if (!dataUrl) {
    // Remove avatar
    try {
      if (window.localStorage) {
        window.localStorage.removeItem(PROFILE_AVATAR_KEY);
      }
      delete memoryStore[PROFILE_AVATAR_KEY];
    } catch {
      // noop
    }
    return true;
  }
  // Limit avatar size to 200KB to be safe with localStorage
  if (dataUrl.length > 200_000) {
    return false;
  }
  return safeLocalStorageSet(PROFILE_AVATAR_KEY, dataUrl);
}

// -------------------------------------------------------------
// Customer Address Management (Batch D2 Demo Persistence)
// -------------------------------------------------------------

export const DEFAULT_ADDRESSES: CustomerAddress[] = [
  {
    id: "addr-home-1",
    label: "Home",
    recipientName: "Dr. Rajeshwar Saxena",
    recipientPhone: "9811122334",
    houseNo: "Flat 402, Royal Palms",
    street: "Vipul Khand 2",
    area: "Gomti Nagar",
    landmark: "Near CMS Gomti Nagar",
    city: "Lucknow",
    state: "Uttar Pradesh",
    pincode: "226010",
    isDefault: true,
    createdAt: "2026-10-15T10:30:00Z",
    updatedAt: "2026-10-15T10:30:00Z",
  },
  {
    id: "addr-work-2",
    label: "Work",
    recipientName: "Dr. Rajeshwar Saxena",
    recipientPhone: "9811122334",
    houseNo: "Clinic 12B, Ground Floor",
    street: "Shahnajaf Road",
    area: "Hazratganj",
    landmark: "Opposite Saharaganj Mall",
    city: "Lucknow",
    state: "Uttar Pradesh",
    pincode: "226001",
    isDefault: false,
    createdAt: "2026-10-18T14:20:00Z",
    updatedAt: "2026-10-18T14:20:00Z",
  },
];

export function getDemoAddresses(): CustomerAddress[] {
  if (typeof window === "undefined") return DEFAULT_ADDRESSES;

  try {
    const raw = safeLocalStorageGet(SAVED_ADDRESSES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        // Return parsed array (even if empty, representing an intentional deletion test)
        return parsed.filter(
          (item) =>
            item &&
            typeof item === "object" &&
            typeof item.id === "string" &&
            typeof item.label === "string" &&
            typeof item.houseNo === "string"
        );
      }
    }

    // Migration step: check legacy single saved address
    const legacyRaw = safeLocalStorageGet(SAVED_ADDRESS_KEY);
    if (legacyRaw) {
      try {
        const legacy: BookingAddress = JSON.parse(legacyRaw);
        if (legacy && (legacy.houseNo || legacy.line1)) {
          const profile = getDemoProfile();
          const migrated: CustomerAddress = {
            id: "addr-migrated-1",
            label: "Home",
            recipientName: profile.fullName || "Dr. Rajeshwar Saxena",
            recipientPhone: profile.phone || "9811122334",
            houseNo: legacy.houseNo || legacy.line1 || "Flat 402",
            street: legacy.street || "Main Road",
            area: legacy.area || "Gomti Nagar",
            landmark: legacy.landmark,
            city: legacy.city || "Lucknow",
            state: legacy.state || "Uttar Pradesh",
            pincode: legacy.pincode || "226010",
            isDefault: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          const list = [migrated, DEFAULT_ADDRESSES[1]];
          safeLocalStorageSet(SAVED_ADDRESSES_KEY, JSON.stringify(list));
          return list;
        }
      } catch {
        // noop
      }
    }

    // Default seed
    safeLocalStorageSet(SAVED_ADDRESSES_KEY, JSON.stringify(DEFAULT_ADDRESSES));
    return DEFAULT_ADDRESSES;
  } catch {
    return DEFAULT_ADDRESSES;
  }
}

export function getDemoAddressById(id: string): CustomerAddress | undefined {
  if (!id) return undefined;
  const addresses = getDemoAddresses();
  return addresses.find((a) => a.id === id);
}

export function isDuplicateAddress(
  candidate: { houseNo: string; street: string; pincode: string },
  excludeId?: string
): boolean {
  const addresses = getDemoAddresses();
  const cHouse = candidate.houseNo.trim().toLowerCase();
  const cStreet = candidate.street.trim().toLowerCase();
  const cPin = candidate.pincode.trim();

  return addresses.some((a) => {
    if (excludeId && a.id === excludeId) return false;
    return (
      a.houseNo.trim().toLowerCase() === cHouse &&
      a.street.trim().toLowerCase() === cStreet &&
      a.pincode.trim() === cPin
    );
  });
}

export function saveDemoAddress(
  data: Omit<CustomerAddress, "id"> & { id?: string }
): CustomerAddress {
  const existing = getDemoAddresses();
  const now = new Date().toISOString();

  let targetId = data.id;
  const isFirstAddress = existing.length === 0;
  const shouldBeDefault = isFirstAddress ? true : Boolean(data.isDefault);

  let updatedList: CustomerAddress[];

  if (targetId) {
    // Editing existing address
    updatedList = existing.map((addr) => {
      if (addr.id === targetId) {
        return {
          ...addr,
          ...data,
          id: targetId,
          isDefault: shouldBeDefault,
          updatedAt: now,
        };
      }
      return shouldBeDefault ? { ...addr, isDefault: false } : addr;
    });
  } else {
    // Adding new address
    targetId = `addr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newAddress: CustomerAddress = {
      id: targetId,
      label: data.label,
      recipientName: data.recipientName.trim(),
      recipientPhone: data.recipientPhone.replace(/\D/g, ""),
      houseNo: data.houseNo.trim(),
      street: data.street.trim(),
      area: data.area.trim(),
      landmark: data.landmark ? data.landmark.trim() : undefined,
      city: data.city.trim() || "Lucknow",
      state: data.state.trim() || "Uttar Pradesh",
      pincode: data.pincode.trim(),
      isDefault: shouldBeDefault,
      createdAt: now,
      updatedAt: now,
    };

    if (shouldBeDefault) {
      updatedList = [
        newAddress,
        ...existing.map((a) => ({ ...a, isDefault: false })),
      ];
    } else {
      updatedList = [newAddress, ...existing];
    }
  }

  // Ensure at least one address is default if list is not empty
  if (updatedList.length > 0 && !updatedList.some((a) => a.isDefault)) {
    updatedList[0].isDefault = true;
  }

  safeLocalStorageSet(SAVED_ADDRESSES_KEY, JSON.stringify(updatedList));

  // Sync default address to legacy SAVED_ADDRESS_KEY for backward compatibility
  const defaultAddr = updatedList.find((a) => a.isDefault) || updatedList[0];
  if (defaultAddr) {
    const legacySnapshot: BookingAddress = {
      houseNo: defaultAddr.houseNo,
      street: defaultAddr.street,
      line1: `${defaultAddr.houseNo}, ${defaultAddr.street}`.trim(),
      area: defaultAddr.area,
      landmark: defaultAddr.landmark,
      pincode: defaultAddr.pincode,
      city: defaultAddr.city,
      state: defaultAddr.state,
    };
    safeLocalStorageSet(SAVED_ADDRESS_KEY, JSON.stringify(legacySnapshot));
  }

  return updatedList.find((a) => a.id === targetId)!;
}

export function deleteDemoAddress(id: string): boolean {
  if (!id) return false;
  const existing = getDemoAddresses();
  const addressToDelete = existing.find((a) => a.id === id);
  if (!addressToDelete) return false;

  const wasDefault = addressToDelete.isDefault;
  let remaining = existing.filter((a) => a.id !== id);

  // If deleted address was default, make the first remaining address default
  if (wasDefault && remaining.length > 0) {
    remaining = remaining.map((addr, idx) =>
      idx === 0 ? { ...addr, isDefault: true, updatedAt: new Date().toISOString() } : addr
    );
  }

  safeLocalStorageSet(SAVED_ADDRESSES_KEY, JSON.stringify(remaining));

  // Update legacy address
  if (remaining.length > 0) {
    const newDefault = remaining.find((a) => a.isDefault) || remaining[0];
    const legacySnapshot: BookingAddress = {
      houseNo: newDefault.houseNo,
      street: newDefault.street,
      line1: `${newDefault.houseNo}, ${newDefault.street}`.trim(),
      area: newDefault.area,
      landmark: newDefault.landmark,
      pincode: newDefault.pincode,
      city: newDefault.city,
      state: newDefault.state,
    };
    safeLocalStorageSet(SAVED_ADDRESS_KEY, JSON.stringify(legacySnapshot));
  } else {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(SAVED_ADDRESS_KEY);
      }
      delete memoryStore[SAVED_ADDRESS_KEY];
    } catch {
      // noop
    }
  }

  return true;
}

export function setDefaultAddress(id: string): boolean {
  if (!id) return false;
  const existing = getDemoAddresses();
  const target = existing.find((a) => a.id === id);
  if (!target) return false;

  const now = new Date().toISOString();
  const updated = existing.map((addr) => ({
    ...addr,
    isDefault: addr.id === id,
    updatedAt: addr.id === id ? now : addr.updatedAt,
  }));

  safeLocalStorageSet(SAVED_ADDRESSES_KEY, JSON.stringify(updated));

  // Update legacy address
  const legacySnapshot: BookingAddress = {
    houseNo: target.houseNo,
    street: target.street,
    line1: `${target.houseNo}, ${target.street}`.trim(),
    area: target.area,
    landmark: target.landmark,
    pincode: target.pincode,
    city: target.city,
    state: target.state,
  };
  safeLocalStorageSet(SAVED_ADDRESS_KEY, JSON.stringify(legacySnapshot));

  return true;
}

export function clearAllAddressesForTesting(): void {
  safeLocalStorageSet(SAVED_ADDRESSES_KEY, JSON.stringify([]));
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(SAVED_ADDRESS_KEY);
    }
    delete memoryStore[SAVED_ADDRESS_KEY];
  } catch {
    // noop
  }
}

// -------------------------------------------------------------
// Saved Payment Methods (Batch D3 Demo Persistence)
// -------------------------------------------------------------

export const DEFAULT_PAYMENT_METHODS: DemoPaymentMethod[] = [
  {
    id: "pay-upi-1",
    type: "UPI",
    upiId: "dr.saxena@oksbi",
    upiProvider: "Google Pay / SBI",
    isDefault: true,
    createdAt: "2026-10-15T11:00:00Z",
  },
  {
    id: "pay-card-2",
    type: "CARD",
    cardNetwork: "Visa",
    cardType: "Debit Card",
    cardholderName: "Dr. Rajeshwar Saxena",
    last4: "4821",
    expiryMonth: "08",
    expiryYear: "28",
    isDefault: false,
    createdAt: "2026-10-20T16:30:00Z",
  },
  {
    id: "pay-card-3",
    type: "CARD",
    cardNetwork: "RuPay",
    cardType: "Credit Card",
    cardholderName: "Dr. Rajeshwar Saxena",
    last4: "7104",
    expiryMonth: "11",
    expiryYear: "29",
    isDefault: false,
    createdAt: "2026-10-22T09:15:00Z",
  },
];

export function getDemoPaymentMethods(): DemoPaymentMethod[] {
  if (typeof window === "undefined") return DEFAULT_PAYMENT_METHODS;

  try {
    const raw = safeLocalStorageGet(PAYMENT_METHODS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        // Return parsed array (even if empty, representing an intentional deletion test)
        return parsed.filter(
          (item) =>
            item &&
            typeof item === "object" &&
            typeof item.id === "string" &&
            (item.type === "CARD" || item.type === "UPI")
        );
      }
    }

    // Default seed
    safeLocalStorageSet(PAYMENT_METHODS_STORAGE_KEY, JSON.stringify(DEFAULT_PAYMENT_METHODS));
    return DEFAULT_PAYMENT_METHODS;
  } catch {
    return DEFAULT_PAYMENT_METHODS;
  }
}

export function getDemoPaymentMethodById(id: string): DemoPaymentMethod | undefined {
  if (!id) return undefined;
  const methods = getDemoPaymentMethods();
  return methods.find((m) => m.id === id);
}

export function saveDemoPaymentMethod(
  data: Omit<DemoPaymentMethod, "id" | "createdAt"> & { id?: string }
): DemoPaymentMethod {
  const existing = getDemoPaymentMethods();
  const now = new Date().toISOString();

  let targetId = data.id;
  const isFirstMethod = existing.length === 0;
  const shouldBeDefault = isFirstMethod ? true : Boolean(data.isDefault);

  let updatedList: DemoPaymentMethod[];

  if (targetId) {
    // Edit existing method
    updatedList = existing.map((m) => {
      if (m.id === targetId) {
        return {
          ...m,
          ...data,
          id: targetId,
          isDefault: shouldBeDefault,
        };
      }
      return shouldBeDefault ? { ...m, isDefault: false } : m;
    });
  } else {
    // Create new method
    targetId = `pay-${data.type.toLowerCase()}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newMethod: DemoPaymentMethod = {
      id: targetId,
      type: data.type,
      cardNetwork: data.cardNetwork,
      cardType: data.cardType,
      cardholderName: data.cardholderName?.trim(),
      last4: data.last4?.replace(/\D/g, "").slice(0, 4),
      expiryMonth: data.expiryMonth?.trim(),
      expiryYear: data.expiryYear?.trim(),
      upiId: data.upiId?.trim().toLowerCase(),
      upiProvider: data.upiProvider?.trim(),
      isDefault: shouldBeDefault,
      createdAt: now,
    };

    if (shouldBeDefault) {
      updatedList = [
        newMethod,
        ...existing.map((m) => ({ ...m, isDefault: false })),
      ];
    } else {
      updatedList = [newMethod, ...existing];
    }
  }

  // Ensure at least one method is default if list is not empty
  if (updatedList.length > 0 && !updatedList.some((m) => m.isDefault)) {
    updatedList[0].isDefault = true;
  }

  safeLocalStorageSet(PAYMENT_METHODS_STORAGE_KEY, JSON.stringify(updatedList));
  return updatedList.find((m) => m.id === targetId)!;
}

export function deleteDemoPaymentMethod(id: string): boolean {
  if (!id) return false;
  const existing = getDemoPaymentMethods();
  const target = existing.find((m) => m.id === id);
  if (!target) return false;

  const wasDefault = target.isDefault;
  let remaining = existing.filter((m) => m.id !== id);

  // If deleted method was default, promote the first remaining method to default
  if (wasDefault && remaining.length > 0) {
    remaining = remaining.map((m, idx) =>
      idx === 0 ? { ...m, isDefault: true } : m
    );
  }

  safeLocalStorageSet(PAYMENT_METHODS_STORAGE_KEY, JSON.stringify(remaining));
  return true;
}

export function setDefaultPaymentMethod(id: string): boolean {
  if (!id) return false;
  const existing = getDemoPaymentMethods();
  const target = existing.find((m) => m.id === id);
  if (!target) return false;

  const updated = existing.map((m) => ({
    ...m,
    isDefault: m.id === id,
  }));

  safeLocalStorageSet(PAYMENT_METHODS_STORAGE_KEY, JSON.stringify(updated));
  return true;
}

export function clearAllPaymentMethodsForTesting(): void {
  safeLocalStorageSet(PAYMENT_METHODS_STORAGE_KEY, JSON.stringify([]));
}
