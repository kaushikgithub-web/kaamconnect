import { Router, Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { BookingStatus } from "@prisma/client";
import { z } from "zod";
import { authenticate, requireCustomer } from "../middleware/auth.middleware";
import { customerBookingController } from "../controllers/customer-booking.controller";
import { customerComplaintController } from "../controllers/customer-complaint.controller";
import { customerPaymentController } from "../controllers/customer-payment.controller";
import { customerPricingIntegrityController } from "../controllers/customer-pricing-integrity.controller";
import { notificationController } from "../controllers/notification.controller";
import { prisma } from "../lib/prisma";
import { sendSuccess, sendError } from "../utils/response";
import { paginationSchema, uuidSchema } from "../utils/admin-validation";
import { AppError } from "../types";

export const customerRouter = Router();

const isTest = process.env.NODE_ENV === "test";

const completionOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 15,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many completion OTP requests. Please try again later.",
      429
    );
  },
});

// Protect all customer routes with authentication and require CUSTOMER role
customerRouter.use(authenticate, requireCustomer);

/**
 * GET /api/v1/customers/profile
 */
customerRouter.get("/profile", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      include: {
        customerProfile: true,
        addresses: { orderBy: { isDefault: "desc" } },
        savedPaymentMethods: {
          orderBy: { isDefault: "desc" },
          select: {
            id: true,
            methodType: true,
            cardNetwork: true,
            cardholderName: true,
            maskedNumber: true,
            expiryMonth: true,
            expiryYear: true,
            upiVpaMasked: true,
            isDefault: true,
            createdAt: true,
          },
        },
      },
    });

    if (!user) {
      throw new AppError("Customer not found.", 404, "CUSTOMER_NOT_FOUND");
    }

    sendSuccess(res, {
      id: user.id,
      phone: user.phone,
      email: user.email,
      role: user.role,
      status: user.status,
      customerProfile: user.customerProfile,
      addresses: user.addresses,
      savedPaymentMethods: user.savedPaymentMethods,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /api/v1/customers/profile
 */
const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  preferredLanguage: z.enum(["hi", "en"]).optional(),
  avatarUrl: z.string().url().optional().or(z.literal("")),
  email: z.string().email().optional().or(z.literal("")),
});

customerRouter.patch("/profile", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = updateProfileSchema.parse(req.body);

    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.email !== undefined) {
        await tx.user.update({
          where: { id: req.user!.id },
          data: { email: parsed.email ? parsed.email.toLowerCase() : null },
        });
      }

      return tx.customerProfile.update({
        where: { userId: req.user!.id },
        data: {
          ...(parsed.fullName !== undefined ? { fullName: parsed.fullName } : {}),
          ...(parsed.preferredLanguage !== undefined
            ? { preferredLanguage: parsed.preferredLanguage }
            : {}),
          ...(parsed.avatarUrl !== undefined ? { avatarUrl: parsed.avatarUrl || null } : {}),
        },
      });
    });

    sendSuccess(res, updated, 200, "Profile updated successfully.");
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/v1/customers/addresses
 * Strictly scopes to req.user.id (IDOR defense)
 */
customerRouter.get("/addresses", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const addresses = await prisma.address.findMany({
      where: { userId: req.user!.id },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });
    sendSuccess(res, addresses);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/v1/customers/addresses
 */
const addressSchema = z.object({
  label: z.enum(["HOME", "WORK", "OTHER"]).default("HOME"),
  recipientName: z.string().min(1).optional().default("Self"),
  recipientPhone: z.string().min(10).optional().default("9811122334"),
  houseNo: z.string().min(1),
  street: z.string().min(1),
  area: z.string().min(1),
  landmark: z.string().optional(),
  city: z.string().default("Lucknow"),
  state: z.string().default("Uttar Pradesh"),
  pincode: z.string().regex(/^\d{6}$/, "Must be a 6-digit Indian pincode"),
  isDefault: z.boolean().optional().default(false),
});

customerRouter.post("/addresses", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = addressSchema.parse(req.body);

    const address = await prisma.$transaction(async (tx) => {
      if (parsed.isDefault) {
        // Demote other defaults
        await tx.address.updateMany({
          where: { userId: req.user!.id, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.address.create({
        data: {
          userId: req.user!.id,
          label: parsed.label,
          recipientName: parsed.recipientName,
          recipientPhone: parsed.recipientPhone,
          houseNo: parsed.houseNo,
          street: parsed.street,
          area: parsed.area,
          landmark: parsed.landmark || null,
          city: parsed.city,
          state: parsed.state,
          pincode: parsed.pincode,
          isDefault: parsed.isDefault,
        },
      });
    });

    sendSuccess(res, address, 201, "Address saved successfully.");
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/v1/customers/addresses/:id
 * Strictly checks address.userId === req.user.id (IDOR defense)
 */
customerRouter.delete("/addresses/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const address = await prisma.address.findUnique({
      where: { id },
    });

    if (!address || address.userId !== req.user!.id) {
      sendError(res, "FORBIDDEN", "Address not found or unauthorized.", 403);
      return;
    }

    await prisma.address.delete({
      where: { id },
    });

    sendSuccess(res, null, 200, "Address deleted successfully.");
  } catch (error) {
    next(error);
  }
});

const addressUpdateSchema = addressSchema.partial().strict();

customerRouter.patch("/addresses/:id", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const addrId = uuidSchema.safeParse(req.params.id);
    const parsed = addressUpdateSchema.safeParse(req.body);
    if (!addrId.success || !parsed.success) {
      sendError(
        res,
        "VALIDATION_ERROR",
        "Invalid address ID or update payload.",
        400,
        parsed.success ? undefined : parsed.error.flatten()
      );
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.address.findUnique({ where: { id: addrId.data } });
      if (!existing || existing.userId !== req.user!.id) {
        return null;
      }

      if (parsed.data.isDefault) {
        await tx.address.updateMany({
          where: { userId: req.user!.id, isDefault: true, id: { not: existing.id } },
          data: { isDefault: false },
        });
      }

      return tx.address.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.label !== undefined ? { label: parsed.data.label } : {}),
          ...(parsed.data.recipientName !== undefined ? { recipientName: parsed.data.recipientName } : {}),
          ...(parsed.data.recipientPhone !== undefined ? { recipientPhone: parsed.data.recipientPhone } : {}),
          ...(parsed.data.houseNo !== undefined ? { houseNo: parsed.data.houseNo } : {}),
          ...(parsed.data.street !== undefined ? { street: parsed.data.street } : {}),
          ...(parsed.data.area !== undefined ? { area: parsed.data.area } : {}),
          ...(parsed.data.landmark !== undefined ? { landmark: parsed.data.landmark || null } : {}),
          ...(parsed.data.city !== undefined ? { city: parsed.data.city } : {}),
          ...(parsed.data.state !== undefined ? { state: parsed.data.state } : {}),
          ...(parsed.data.pincode !== undefined ? { pincode: parsed.data.pincode } : {}),
          ...(parsed.data.isDefault !== undefined ? { isDefault: parsed.data.isDefault } : {}),
        },
      });
    });

    if (!updated) {
      sendError(res, "FORBIDDEN", "Address not found or unauthorized.", 403);
      return;
    }

    sendSuccess(res, updated, 200, "Address updated successfully.");
  } catch (error) {
    next(error);
  }
});

customerRouter.post(
  "/addresses/:id/default",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const addrId = uuidSchema.safeParse(req.params.id);
      if (!addrId.success) {
        sendError(res, "VALIDATION_ERROR", "Invalid address ID parameter.", 400);
        return;
      }

      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.address.findUnique({ where: { id: addrId.data } });
        if (!existing || existing.userId !== req.user!.id) {
          return null;
        }

        await tx.address.updateMany({
          where: { userId: req.user!.id, isDefault: true, id: { not: existing.id } },
          data: { isDefault: false },
        });

        return tx.address.update({
          where: { id: existing.id },
          data: { isDefault: true },
        });
      });

      if (!updated) {
        sendError(res, "FORBIDDEN", "Address not found or unauthorized.", 403);
        return;
      }

      sendSuccess(res, updated, 200, "Default address updated successfully.");
    } catch (error) {
      next(error);
    }
  }
);

const listCustomerBookingsQuerySchema = paginationSchema
  .extend({
    status: z.nativeEnum(BookingStatus).optional(),
  })
  .strict();

/**
 * GET /api/v1/customers/bookings
 * Scoped strictly to caller customerId; paginated and sanitized (never exposes internal OTP hashes).
 */
customerRouter.get("/bookings", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsed = listCustomerBookingsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      sendError(res, "VALIDATION_ERROR", "Invalid bookings query parameters.", 400, parsed.error.flatten());
      return;
    }

    const { page, limit, status } = parsed.data;
    const where = {
      customerId: req.user!.id,
      ...(status ? { status } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          bookingReference: true,
          serviceId: true,
          providerId: true,
          status: true,
          paymentStatus: true,
          assignmentStatus: true,
          quotationStatus: true,
          serviceNameSnapshotEn: true,
          serviceNameSnapshotHi: true,
          pricingTypeSnapshot: true,
          pricingModelSnapshot: true,
          unitSnapshot: true,
          scheduledDate: true,
          scheduledTimeSlot: true,
          addressArea: true,
          addressCity: true,
          addressPincode: true,
          currency: true,
          totalAmount: true,
          totalAmountPaise: true,
          isEmergency: true,
          createdAt: true,
          updatedAt: true,
          service: {
            select: {
              id: true,
              slug: true,
              nameEn: true,
              nameHi: true,
              pricingType: true,
              unit: true,
            },
          },
          provider: {
            select: {
              id: true,
              fullName: true,
              rating: true,
              tradeCategory: true,
              avatarUrl: true,
            },
          },
          payments: {
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              paymentReference: true,
              quotationId: true,
              amount: true,
              amountPaise: true,
              capturedAmountPaise: true,
              refundedAmountPaise: true,
              currency: true,
              paymentMethod: true,
              status: true,
              createdAt: true,
            },
          },
        },
      }),
      prisma.booking.count({ where }),
    ]);

    sendSuccess(res, {
      items: items.map((b) => ({
        ...b,
        totalAmount: b.totalAmount.toFixed(2),
        payments: b.payments.map((p) => ({
          ...p,
          amount: p.amount.toFixed(2),
        })),
      })),
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    next(error);
  }
});

// ==========================================
// Customer Booking Lifecycle & Completion OTP (Batch 2D-F)
// ==========================================
customerRouter.get("/bookings/:bookingId", (req, res, next) =>
  customerBookingController.getBooking(req, res, next)
);

customerRouter.get("/bookings/:bookingId/timeline", (req, res, next) =>
  customerBookingController.getTimeline(req, res, next)
);

customerRouter.get("/bookings/:bookingId/evidence/:photoId/view", (req, res, next) =>
  customerBookingController.getEvidenceViewUrl(req, res, next)
);

customerRouter.post(
  "/bookings/:bookingId/completion-otp",
  completionOtpLimiter,
  (req, res, next) => customerBookingController.requestCompletionOtp(req, res, next)
);

customerRouter.post(
  "/bookings/:bookingId/confirm-completion",
  completionOtpLimiter,
  (req, res, next) => customerBookingController.confirmCompletion(req, res, next)
);

customerRouter.post("/bookings/:bookingId/cancel", (req, res, next) =>
  customerBookingController.cancelBooking(req, res, next)
);

// ==========================================
// Customer Complaints & Evidence (Batch 2D-G)
// ==========================================
const complaintMutationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many complaint requests. Please try again later.",
      429
    );
  },
});

customerRouter.post(
  "/bookings/:bookingId/complaints",
  complaintMutationLimiter,
  (req, res, next) => customerComplaintController.create(req, res, next)
);

customerRouter.get("/complaints", (req, res, next) =>
  customerComplaintController.list(req, res, next)
);

customerRouter.get("/complaints/:complaintId", (req, res, next) =>
  customerComplaintController.get(req, res, next)
);

customerRouter.get("/complaints/:complaintId/timeline", (req, res, next) =>
  customerComplaintController.getTimeline(req, res, next)
);

customerRouter.post(
  "/complaints/:complaintId/responses",
  complaintMutationLimiter,
  (req, res, next) => customerComplaintController.addResponse(req, res, next)
);

customerRouter.post(
  "/complaints/:complaintId/evidence/upload-intent",
  complaintMutationLimiter,
  (req, res, next) => customerComplaintController.requestEvidenceUploadIntent(req, res, next)
);

customerRouter.post(
  "/complaints/:complaintId/evidence/:evidenceId/confirm",
  complaintMutationLimiter,
  (req, res, next) => customerComplaintController.confirmEvidenceUpload(req, res, next)
);

customerRouter.get(
  "/complaints/:complaintId/evidence/:evidenceId/view",
  (req, res, next) => customerComplaintController.getEvidenceViewUrl(req, res, next)
);

// ==========================================
// Customer Payments & Refund Requests (Batch 2D-H)
// ==========================================
customerRouter.get("/payments", (req, res, next) =>
  customerPaymentController.listPayments(req, res, next)
);

customerRouter.get("/refunds", (req, res, next) =>
  customerPaymentController.listRefunds(req, res, next)
);

customerRouter.get("/refunds/:refundId", (req, res, next) =>
  customerPaymentController.getRefund(req, res, next)
);

customerRouter.get("/bookings/:bookingId/payment", (req, res, next) =>
  customerPaymentController.getBookingPayment(req, res, next)
);

customerRouter.post("/bookings/:bookingId/payments", (req, res, next) =>
  customerPaymentController.createPayment(req, res, next)
);

customerRouter.get("/payments/:paymentId", (req, res, next) =>
  customerPaymentController.getPayment(req, res, next)
);

customerRouter.post("/payments/:paymentId/retry", (req, res, next) =>
  customerPaymentController.retryPayment(req, res, next)
);

customerRouter.post("/payments/:paymentId/refund-requests", (req, res, next) =>
  customerPaymentController.requestRefund(req, res, next)
);

// ==========================================
// Hybrid Pricing, Quotations, Invoice & Integrity Reporting (Batch 2D-I)
// ==========================================
const integrityReportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    sendError(
      res,
      "TOO_MANY_REQUESTS",
      "Too many integrity report requests. Please try again later.",
      429
    );
  },
});

customerRouter.get("/services/:serviceId/pricing", (req, res, next) =>
  customerBookingController.getServicePricing(req, res, next)
);

customerRouter.post("/bookings", (req, res, next) =>
  customerBookingController.createBooking(req, res, next)
);

customerRouter.get("/bookings/:bookingId/invoice", (req, res, next) =>
  customerBookingController.getInvoice(req, res, next)
);

customerRouter.get("/bookings/:bookingId/quotations", (req, res, next) =>
  customerPricingIntegrityController.listQuotations(req, res, next)
);

customerRouter.post("/bookings/:bookingId/quotations/:quotationId/approve", (req, res, next) =>
  customerPricingIntegrityController.approveQuotation(req, res, next)
);

customerRouter.post("/bookings/:bookingId/quotations/:quotationId/reject", (req, res, next) =>
  customerPricingIntegrityController.rejectQuotation(req, res, next)
);

customerRouter.post(
  "/bookings/:bookingId/quotations/:quotationId/request-clarification",
  (req, res, next) =>
    customerPricingIntegrityController.requestClarification(req, res, next)
);

customerRouter.post(
  "/bookings/:bookingId/integrity-reports",
  integrityReportLimiter,
  (req, res, next) =>
    customerPricingIntegrityController.createIntegrityReport(req, res, next)
);

customerRouter.get("/integrity-reports", (req, res, next) =>
  customerPricingIntegrityController.listIntegrityReports(req, res, next)
);

customerRouter.get("/integrity-reports/:reportId", (req, res, next) =>
  customerPricingIntegrityController.getIntegrityReport(req, res, next)
);

customerRouter.post(
  "/integrity-reports/:reportId/evidence/upload-intent",
  integrityReportLimiter,
  (req, res, next) =>
    customerPricingIntegrityController.requestEvidenceUploadIntent(req, res, next)
);

customerRouter.post(
  "/integrity-reports/:reportId/evidence/:evidenceId/confirm",
  integrityReportLimiter,
  (req, res, next) =>
    customerPricingIntegrityController.confirmEvidenceUpload(req, res, next)
);

customerRouter.get("/integrity-reports/:reportId/evidence/:evidenceId/view", (req, res, next) =>
  customerPricingIntegrityController.getEvidenceViewUrl(req, res, next)
);

// ==========================================
// Notification Center & Preferences (Batch 2D-J)
// ==========================================
customerRouter.get("/notifications", (req, res, next) =>
  notificationController.listCustomerNotifications(req, res, next)
);

customerRouter.get("/notifications/unread-count", (req, res, next) =>
  notificationController.getCustomerUnreadCount(req, res, next)
);

customerRouter.post("/notifications/read-all", (req, res, next) =>
  notificationController.markAllCustomerNotificationsRead(req, res, next)
);

customerRouter.patch("/notifications/:notificationId/read", (req, res, next) =>
  notificationController.markCustomerNotificationRead(req, res, next)
);

customerRouter.get("/notification-preferences", (req, res, next) =>
  notificationController.getPreferences(req, res, next)
);

customerRouter.patch("/notification-preferences", (req, res, next) =>
  notificationController.updatePreferences(req, res, next)
);
