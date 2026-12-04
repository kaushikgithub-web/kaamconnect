export type PricingType = "FIXED" | "QUOTE" | "DAILY_WAGE";

export type BookingStatus =
  | "REQUESTED"
  | "UNDER_REVIEW"
  | "PROVIDER_ASSIGNMENT_PENDING"
  | "PROVIDER_ASSIGNED"
  | "PROVIDER_ACCEPTED"
  | "QUOTATION_PENDING"
  | "QUOTATION_SUBMITTED"
  | "QUOTATION_APPROVED"
  | "ON_THE_WAY"
  | "WORK_STARTED"
  | "WORK_COMPLETED"
  | "CUSTOMER_CONFIRMED"
  | "PAYMENT_PENDING"
  | "PAID"
  | "SETTLEMENT_PENDING"
  | "SETTLED"
  | "CANCELLED"
  | "DISPUTED"
  | "REFUNDED"
  | "ASSIGNED"
  | "IN_PROGRESS"
  | "COMPLETED";

export type PaymentStatus = "PENDING" | "PAID" | "REFUNDED" | "CASH_ON_DELIVERY";

export type VerificationStatus = "PENDING" | "VERIFIED" | "REJECTED";

export type ProviderAvailability = "ONLINE" | "BUSY" | "OFFLINE";

export interface ServiceCategory {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  iconName: string;
  description: string;
  descriptionHi: string;
  startingPrice: number;
  pricingType: PricingType;
  unit: string;
  image: string;
  isPopular?: boolean;
  activeCount?: number;
}

export interface ServiceItem {
  id: string;
  categoryId: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  description: string;
  descriptionHi?: string;
  price: number;
  pricingType: PricingType;
  unit: string;
  estimatedDuration: string;
  popular?: boolean;
  included: string[];
  excluded?: string[];
  inspectionPrice?: number;
  additionalChargesInfo?: string;
  additionalChargesInfoHi?: string;
}

export interface Provider {
  id: string;
  name: string;
  phone: string;
  trade: string;
  tradeHi: string;
  avatar: string;
  rating: number;
  reviewsCount: number;
  experienceYears: number;
  completedJobs: number;
  verificationStatus: VerificationStatus;
  availability: ProviderAvailability;
  city: string;
  distanceKm?: number;
  dailyRate?: number;
  hourlyRate?: number;
  skills: string[];
  badges: string[];
  bio: string;
}

export type AddressLabel = "Home" | "Work" | "Other";

export interface CustomerAddress {
  id: string;
  label: AddressLabel;
  recipientName: string;
  recipientPhone: string;
  houseNo: string;
  street: string;
  area: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface BookingAddress {
  houseNo?: string;
  street?: string;
  line1: string;
  area: string;
  landmark?: string;
  pincode: string;
  city: string;
  state?: string;
}

export interface Booking {
  id: string;
  bookingCode: string;
  bookingReference?: string;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  alternatePhone?: string;
  serviceId: string;
  serviceName: string;
  serviceNameHi?: string;
  category?: string;
  categorySlug?: string;
  problemDescription?: string;
  additionalInstructions?: string;
  photos?: string[];
  appointmentDate?: string;
  appointmentTime?: string;
  scheduledDate: string;
  scheduledTimeSlot: string;
  address: BookingAddress;
  pricingType: PricingType;
  estimatedPrice?: number;
  baseAmount: number;
  materialCharges?: number;
  platformFee: number;
  totalAmount: number;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  providerId?: string;
  providerName?: string;
  providerPhone?: string;
  providerRating?: number;
  providerExperience?: string;
  providerSkills?: string[];
  providerPhoto?: string;
  quotation?: Quotation;
  cancellation?: BookingCancellation;
  complaints?: DemoComplaint[];
  timelineHistory?: {
    status: BookingStatus;
    timestamp: string;
    note?: string;
  }[];
  otpStart?: string;
  otpEnd?: string;
  notes?: string;
  createdAt: string;
  completedAt?: string;
}

export interface Quotation {
  id: string;
  quotationNumber: string;
  bookingId: string;
  bookingReference: string;
  inspectorName?: string;
  inspectorPhone?: string;
  laborCharges: number;
  materialCharges: number;
  otherCharges?: number;
  totalAmount: number;
  notes?: string;
  validityHours?: number;
  createdAt: string;
  status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
  decisionAt?: string;
}

export interface BookingCancellation {
  reason: string;
  notes?: string;
  cancelledAt: string;
  cancelledBy: "CUSTOMER" | "PROVIDER" | "ADMIN";
  refundStatus?: "NOT_APPLICABLE" | "PENDING" | "PROCESSED";
}

export interface DemoComplaint {
  id: string;
  ticketId: string;
  bookingReference: string;
  category:
    | "PROVIDER_NOT_ARRIVED"
    | "WORK_QUALITY"
    | "PRICING_DISPUTE"
    | "BEHAVIOUR"
    | "BOOKING_ISSUE"
    | "OTHER";
  categoryLabel: string;
  description: string;
  status: "SUBMITTED" | "UNDER_REVIEW" | "RESOLVED";
  createdAt: string;
}

export interface TimelineEvent {
  status: BookingStatus;
  titleEn: string;
  titleHi: string;
  descriptionEn: string;
  descriptionHi: string;
  timestamp?: string;
  isCompleted?: boolean;
  isCurrent?: boolean;
}

export interface CustomerReview {
  id: string;
  customerName: string;
  city: string;
  rating: number;
  serviceName: string;
  comment: string;
  date: string;
  verified: boolean;
  avatar?: string;
}

export interface CustomerProfile {
  id: string;
  fullName: string;
  phone: string;
  email?: string;
  preferredLanguage: "en" | "hi";
  avatarUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export type CardNetwork = "Visa" | "Mastercard" | "RuPay";
export type CardType = "Credit Card" | "Debit Card";
export type PaymentMethodType = "CARD" | "UPI";

export interface DemoPaymentMethod {
  id: string;
  type: PaymentMethodType;
  cardNetwork?: CardNetwork;
  cardType?: CardType;
  cardholderName?: string;
  last4?: string; // 4 digits only e.g. "4821"
  expiryMonth?: string; // MM
  expiryYear?: string; // YY
  upiId?: string; // e.g. "dr.saxena@oksbi"
  upiProvider?: string; // e.g. "Google Pay", "PhonePe", "Paytm", "BHIM UPI"
  isDefault: boolean;
  createdAt: string;
}

export interface CityHub {
  id: string;
  name: string;
  nameHi: string;
  state: string;
  pincodes: string[];
  isActive: boolean;
}
