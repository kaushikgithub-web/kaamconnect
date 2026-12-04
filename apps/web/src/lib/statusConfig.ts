import { Booking, BookingStatus, TimelineEvent } from "@/types";

export interface StatusMeta {
  key: BookingStatus;
  labelEn: string;
  labelHi: string;
  descriptionEn: string;
  descriptionHi: string;
  badgeVariant: "default" | "secondary" | "success" | "warning" | "danger" | "outline";
  stageOrder: number; // 1 to 7 for linear standard flow, -1 for cancellation/dispute
  isTerminal?: boolean;
}

export const STATUS_CONFIG: Record<BookingStatus, StatusMeta> = {
  REQUESTED: {
    key: "REQUESTED",
    labelEn: "Booking Requested",
    labelHi: "अनुरोध प्राप्त",
    descriptionEn: "Your request has been submitted and is awaiting operational review.",
    descriptionHi: "आपका अनुरोध दर्ज कर लिया गया है और संचालन समीक्षाधीन है।",
    badgeVariant: "warning",
    stageOrder: 1,
  },
  UNDER_REVIEW: {
    key: "UNDER_REVIEW",
    labelEn: "Under Review",
    labelHi: "समीक्षाधीन",
    descriptionEn: "Team is reviewing locality coverage and job specifications.",
    descriptionHi: "स्थानीय उपलब्धता और कार्य विवरण की समीक्षा की जा रही है।",
    badgeVariant: "warning",
    stageOrder: 1,
  },
  PROVIDER_ASSIGNMENT_PENDING: {
    key: "PROVIDER_ASSIGNMENT_PENDING",
    labelEn: "Matching Professional",
    labelHi: "कारीगर मिलान जारी",
    descriptionEn: "Matching with verified service professionals in your area.",
    descriptionHi: "आपके इलाके में सत्यापित कारीगरों से संपर्क किया जा रहा है।",
    badgeVariant: "warning",
    stageOrder: 2,
  },
  PROVIDER_ASSIGNED: {
    key: "PROVIDER_ASSIGNED",
    labelEn: "Provider Assigned",
    labelHi: "कारीगर असाइन हुआ",
    descriptionEn: "A verified professional has been assigned and notified of your job.",
    descriptionHi: "सत्यापित पेशेवर को असाइन कर दिया गया है।",
    badgeVariant: "secondary",
    stageOrder: 2,
  },
  ASSIGNED: {
    key: "ASSIGNED",
    labelEn: "Provider Assigned",
    labelHi: "कारीगर असाइन हुआ",
    descriptionEn: "A verified professional has been assigned to your booking.",
    descriptionHi: "सत्यापित पेशेवर को असाइन कर दिया गया है।",
    badgeVariant: "secondary",
    stageOrder: 2,
  },
  PROVIDER_ACCEPTED: {
    key: "PROVIDER_ACCEPTED",
    labelEn: "Booking Confirmed by Pro",
    labelHi: "कारीगर द्वारा स्वीकार",
    descriptionEn: "Professional has accepted the dispatch schedule.",
    descriptionHi: "कारीगर ने कार्य अनुसूची स्वीकार कर ली है।",
    badgeVariant: "secondary",
    stageOrder: 3,
  },
  QUOTATION_PENDING: {
    key: "QUOTATION_PENDING",
    labelEn: "Inspection Pending",
    labelHi: "निरीक्षण शेष",
    descriptionEn: "Professional will visit for on-site assessment before submitting quotation.",
    descriptionHi: "कोटेशन तैयार करने हेतु ऑन-साइट परीक्षण किया जाएगा।",
    badgeVariant: "warning",
    stageOrder: 3,
  },
  QUOTATION_SUBMITTED: {
    key: "QUOTATION_SUBMITTED",
    labelEn: "Quotation Awaiting Approval",
    labelHi: "कोटेशन अनुमोदन हेतु शेष",
    descriptionEn: "Inspection quotation submitted. Please review and approve to proceed.",
    descriptionHi: "कोटेशन प्रस्तुत कर दिया गया है। कृपया आगे बढ़ने हेतु अनुमोदन दें।",
    badgeVariant: "warning",
    stageOrder: 3,
  },
  QUOTATION_APPROVED: {
    key: "QUOTATION_APPROVED",
    labelEn: "Quotation Approved",
    labelHi: "कोटेशन स्वीकृत",
    descriptionEn: "You approved the inspection quotation. Work schedule confirmed.",
    descriptionHi: "आपने कोटेशन स्वीकृत किया। कार्य अनुसूची तय हुई।",
    badgeVariant: "success",
    stageOrder: 3,
  },
  ON_THE_WAY: {
    key: "ON_THE_WAY",
    labelEn: "Pro On The Way",
    labelHi: "कारीगर रास्ते में है",
    descriptionEn: "Technician has departed and is en route to your service address.",
    descriptionHi: "कारीगर आपके पते के लिए रवाना हो चुका है।",
    badgeVariant: "secondary",
    stageOrder: 4,
  },
  IN_PROGRESS: {
    key: "IN_PROGRESS",
    labelEn: "Service In Progress",
    labelHi: "कार्य प्रगति पर",
    descriptionEn: "Technician has arrived, verified start OTP, and commenced the work.",
    descriptionHi: "कारीगर ने कार्य शुरू कर दिया है।",
    badgeVariant: "secondary",
    stageOrder: 5,
  },
  WORK_STARTED: {
    key: "WORK_STARTED",
    labelEn: "Work Started",
    labelHi: "कार्य प्रारंभ",
    descriptionEn: "Technician entered Start OTP and work is currently in progress.",
    descriptionHi: "स्टार्ट OTP सत्यापित होकर कार्य चल रहा है।",
    badgeVariant: "secondary",
    stageOrder: 5,
  },
  WORK_COMPLETED: {
    key: "WORK_COMPLETED",
    labelEn: "Work Completed",
    labelHi: "कार्य पूर्ण हुआ",
    descriptionEn: "Professional has completed the job. Please inspect before sharing OTP.",
    descriptionHi: "कार्य पूर्ण हो चुका है। कृपया जांच कर ही OTP साझा करें।",
    badgeVariant: "success",
    stageOrder: 6,
  },
  CUSTOMER_CONFIRMED: {
    key: "CUSTOMER_CONFIRMED",
    labelEn: "Customer Verified",
    labelHi: "ग्राहक द्वारा संतुष्टि",
    descriptionEn: "Completion OTP validated and customer satisfaction confirmed.",
    descriptionHi: "संतुष्टि उपरांत कम्प्लीशन OTP साझा हुआ।",
    badgeVariant: "success",
    stageOrder: 6,
  },
  PAYMENT_PENDING: {
    key: "PAYMENT_PENDING",
    labelEn: "Payment Pending",
    labelHi: "भुगतान शेष",
    descriptionEn: "Work done. Pay direct via UPI or cash to the technician.",
    descriptionHi: "कार्य संपन्न। UPI अथवा नकद भुगतान करें।",
    badgeVariant: "warning",
    stageOrder: 7,
  },
  PAID: {
    key: "PAID",
    labelEn: "Paid & Invoiced",
    labelHi: "भुगतान संपन्न",
    descriptionEn: "Payment settled. 7-day service warranty active.",
    descriptionHi: "भुगतान प्राप्त। 7 दिन की वारंटी सक्रिय।",
    badgeVariant: "success",
    stageOrder: 7,
    isTerminal: true,
  },
  COMPLETED: {
    key: "COMPLETED",
    labelEn: "Job Completed",
    labelHi: "सेवा पूर्ण",
    descriptionEn: "Service fully completed and closed successfully.",
    descriptionHi: "सेवा सफलतापूर्वक संपन्न हुई।",
    badgeVariant: "success",
    stageOrder: 7,
    isTerminal: true,
  },
  SETTLEMENT_PENDING: {
    key: "SETTLEMENT_PENDING",
    labelEn: "Settlement Pending",
    labelHi: "सेटेलमेंट शेष",
    descriptionEn: "Internal partner payout settlement in progress.",
    descriptionHi: "पार्टनर भुगतान प्रक्रिया में है।",
    badgeVariant: "outline",
    stageOrder: 7,
    isTerminal: true,
  },
  SETTLED: {
    key: "SETTLED",
    labelEn: "Settled & Closed",
    labelHi: "खाता बंद",
    descriptionEn: "Booking lifecycle completed and closed in records.",
    descriptionHi: "बुकिंग पूर्ण रूप से संपन्न व बंद।",
    badgeVariant: "success",
    stageOrder: 7,
    isTerminal: true,
  },
  CANCELLED: {
    key: "CANCELLED",
    labelEn: "Booking Cancelled",
    labelHi: "बुकिंग निरस्त",
    descriptionEn: "This booking was cancelled. No charges applied.",
    descriptionHi: "यह बुकिंग निरस्त कर दी गई है। कोई शुल्क नहीं लिया गया।",
    badgeVariant: "danger",
    stageOrder: -1,
    isTerminal: true,
  },
  DISPUTED: {
    key: "DISPUTED",
    labelEn: "Under Support Dispute",
    labelHi: "विवाद जांच में",
    descriptionEn: "A customer issue ticket is currently under review by support.",
    descriptionHi: "समस्या टिकट सहायता टीम के परीक्षण में है।",
    badgeVariant: "danger",
    stageOrder: -1,
  },
  REFUNDED: {
    key: "REFUNDED",
    labelEn: "Payment Refunded",
    labelHi: "धनवापसी पूर्ण",
    descriptionEn: "Any applicable fees have been reversed to the source account.",
    descriptionHi: "लागू शुल्क मूल खाते में वापस भेज दिया गया है।",
    badgeVariant: "outline",
    stageOrder: -1,
    isTerminal: true,
  },
};

export function getStatusConfig(status: BookingStatus): StatusMeta {
  return (
    STATUS_CONFIG[status] || {
      key: status,
      labelEn: status.replace(/_/g, " "),
      labelHi: status,
      descriptionEn: "Status update pending.",
      descriptionHi: "स्थिति विवरण शेष।",
      badgeVariant: "outline",
      stageOrder: 1,
    }
  );
}

// Generate a realistic 5-stage standard progression for a booking
export function getTimelineForBooking(booking: Booking): TimelineEvent[] {
  const isCancelled = booking.status === "CANCELLED";
  const isDisputed = booking.status === "DISPUTED";
  const isQuote = booking.pricingType === "QUOTE";

  if (isCancelled) {
    return [
      {
        status: "REQUESTED",
        titleEn: "Booking Placed",
        titleHi: "बुकिंग दर्ज",
        descriptionEn: "Initial booking request submitted by customer.",
        descriptionHi: "ग्राहक द्वारा प्रारंभिक अनुरोध दर्ज किया गया।",
        timestamp: booking.createdAt ? new Date(booking.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : undefined,
        isCompleted: true,
      },
      {
        status: "CANCELLED",
        titleEn: "Booking Cancelled",
        titleHi: "बुकिंग निरस्त",
        descriptionEn: booking.cancellation?.reason || "Booking was cancelled upon customer request.",
        descriptionHi: booking.cancellation?.reason || "ग्राहक के अनुरोध पर बुकिंग निरस्त कर दी गई।",
        timestamp: booking.cancellation?.cancelledAt ? new Date(booking.cancellation.cancelledAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : undefined,
        isCurrent: true,
        isCompleted: true,
      },
    ];
  }

  // Normal progression stages:
  // 1: Requested / Under Review
  // 2: Provider Assigned / Accepted
  // 3: Quotation / Pre-dispatch
  // 4: On The Way
  // 5: Work Started
  // 6: Work Completed / Paid

  const currentStage = getStatusConfig(booking.status).stageOrder;

  const baseStages: {
    status: BookingStatus;
    titleEn: string;
    titleHi: string;
    descriptionEn: string;
    descriptionHi: string;
    stageNum: number;
    time?: string;
  }[] = [
    {
      status: "REQUESTED",
      titleEn: "Request Submitted",
      titleHi: "अनुरोध प्राप्त",
      descriptionEn: "Booking request confirmed and stored locally.",
      descriptionHi: "बुकिंग अनुरोध दर्ज कर लिया गया है।",
      stageNum: 1,
      time: booking.createdAt ? new Date(booking.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : undefined,
    },
    {
      status: "PROVIDER_ASSIGNED",
      titleEn: "Technician Assigned",
      titleHi: "कारीगर असाइन",
      descriptionEn: booking.providerName
        ? `Assigned to ${booking.providerName} (Sample pro).`
        : "Awaiting technician allocation in your locality.",
      descriptionHi: booking.providerName
        ? `${booking.providerName} को असाइन किया गया।`
        : "कारीगर असाइन होने की प्रतीक्षा में।",
      stageNum: 2,
    },
  ];

  if (isQuote) {
    baseStages.push({
      status: "QUOTATION_SUBMITTED",
      titleEn: "Inspection & Quote",
      titleHi: "निरीक्षण व कोटेशन",
      descriptionEn: booking.quotation
        ? `Quotation of ₹${booking.quotation.totalAmount} (${booking.quotation.status}).`
        : "Technician visits property to evaluate exact job scope.",
      descriptionHi: booking.quotation
        ? `कोटेशन राशि ₹${booking.quotation.totalAmount}`
        : "कारीगर स्थल निरीक्षण कर कोटेशन प्रस्तुत करेगा।",
      stageNum: 3,
    });
  }

  baseStages.push(
    {
      status: "ON_THE_WAY",
      titleEn: "On The Way",
      titleHi: "रास्ते में हैं",
      descriptionEn: "Technician en route to Lucknow service address.",
      descriptionHi: "कारीगर आपके पते के लिए रवाना हो चुका है।",
      stageNum: 4,
    },
    {
      status: "WORK_STARTED",
      titleEn: "Service In Progress",
      titleHi: "कार्य प्रगति पर",
      descriptionEn: "Start OTP validated. Work being executed.",
      descriptionHi: "कार्य कुशलतापूर्वक संपन्न किया जा रहा है।",
      stageNum: 5,
    },
    {
      status: "COMPLETED",
      titleEn: "Completed & Settled",
      titleHi: "कार्य पूर्ण व भुगतान",
      descriptionEn: "Completion OTP confirmed. 7-day warranty active.",
      descriptionHi: "संतुष्टि उपरांत कार्य पूर्ण। 7 दिन की वारंटी सक्रिय।",
      stageNum: 6,
      time: booking.completedAt ? new Date(booking.completedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : undefined,
    }
  );

  return baseStages.map((s) => {
    const isCompleted = currentStage > s.stageNum;
    const isCurrent = currentStage === s.stageNum;
    return {
      status: s.status,
      titleEn: s.titleEn,
      titleHi: s.titleHi,
      descriptionEn: s.descriptionEn,
      descriptionHi: s.descriptionHi,
      timestamp: isCompleted || isCurrent ? s.time : undefined,
      isCompleted,
      isCurrent,
    };
  });
}
