import { Request } from "express";
import { z } from "zod";
import { AdminActorContext } from "../services/admin-directory.service";
import { RequestMeta } from "../services/admin-auth.service";

export const uuidSchema = z.string().uuid("Invalid UUID identifier");

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const booleanQuerySchema = z.enum(["true", "false"]).transform((v) => v === "true");

export const reasonBodySchema = z.object({
  reason: z.string().trim().min(10, "Reason must be at least 10 characters").max(500),
});

const HTML_OR_SCRIPT_PATTERN = /<[^>]*>|javascript:|on\w+\s*=/i;

export function safeTextSchema(min: number, max: number, label = "Text") {
  return z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters`)
    .max(max, `${label} must be at most ${max} characters`)
    .refine((val) => !HTML_OR_SCRIPT_PATTERN.test(val), {
      message: `${label} must not contain HTML or executable content`,
    });
}

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Slug must be at least 2 characters")
  .max(100, "Slug must be at most 100 characters")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must contain only lowercase letters, numbers, and hyphens");

export function maskPhoneNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function getAdminActor(req: Request): AdminActorContext {
  return {
    userId: req.admin!.userId,
    adminProfileId: req.admin!.adminProfileId,
    role: req.admin!.role,
    sessionId: req.admin!.sessionId,
  };
}

export function getAdminRequestMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip || req.socket.remoteAddress || null,
    userAgent: req.headers["user-agent"] || null,
  };
}
