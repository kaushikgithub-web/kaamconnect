import { AdminRole } from "@prisma/client";
import { AppError } from "../types";

export const AdminPermission = {
  // Platform Administration
  ADMIN_USERS_READ: "ADMIN_USERS_READ",
  ADMIN_USERS_MANAGE: "ADMIN_USERS_MANAGE",
  ADMIN_INVITATIONS_READ: "ADMIN_INVITATIONS_READ",
  ADMIN_INVITATIONS_CREATE: "ADMIN_INVITATIONS_CREATE",
  ADMIN_INVITATIONS_RESEND: "ADMIN_INVITATIONS_RESEND",
  ADMIN_INVITATIONS_REVOKE: "ADMIN_INVITATIONS_REVOKE",
  ADMIN_AUDIT_READ: "ADMIN_AUDIT_READ",
  ADMIN_SESSIONS_SELF: "ADMIN_SESSIONS_SELF",
  ADMIN_SESSIONS_REVOKE_ANY: "ADMIN_SESSIONS_REVOKE_ANY",

  // Provider KYC
  KYC_QUEUE_READ: "KYC_QUEUE_READ",
  KYC_PROVIDER_READ: "KYC_PROVIDER_READ",
  KYC_DOCUMENT_VIEW: "KYC_DOCUMENT_VIEW",
  KYC_REVIEW_SUBMIT: "KYC_REVIEW_SUBMIT",
  KYC_ENDORSE_STAGE1: "KYC_ENDORSE_STAGE1",
  KYC_DECIDE_STAGE2: "KYC_DECIDE_STAGE2",
  KYC_REJECT: "KYC_REJECT",
  KYC_ESCALATE: "KYC_ESCALATE",
  KYC_HISTORY_READ: "KYC_HISTORY_READ",
  KYC_LEGAL_HOLD_MANAGE: "KYC_LEGAL_HOLD_MANAGE",

  // Operations
  PROVIDERS_READ: "PROVIDERS_READ",
  PROVIDERS_SUSPEND: "PROVIDERS_SUSPEND",
  PROVIDERS_REACTIVATE: "PROVIDERS_REACTIVATE",
  PROVIDERS_OPERATIONS_MANAGE: "PROVIDERS_OPERATIONS_MANAGE",
  PROVIDERS_CATALOGUE_MANAGE: "PROVIDERS_CATALOGUE_MANAGE",

  // Service Catalogue
  CATALOGUE_READ: "CATALOGUE_READ",
  CATALOGUE_WRITE: "CATALOGUE_WRITE",

  // Geography (CityHub & Service Areas)
  GEOGRAPHY_READ: "GEOGRAPHY_READ",
  GEOGRAPHY_WRITE: "GEOGRAPHY_WRITE",

  // Bookings & Manual Assignment
  BOOKINGS_READ: "BOOKINGS_READ",
  BOOKINGS_ASSIGN: "BOOKINGS_ASSIGN",
  BOOKINGS_REASSIGN: "BOOKINGS_REASSIGN",

  // Complaints & Disputes (Batch 2D-G)
  COMPLAINTS_READ: "COMPLAINTS_READ",
  COMPLAINTS_ASSIGN: "COMPLAINTS_ASSIGN",
  COMPLAINTS_INVESTIGATE: "COMPLAINTS_INVESTIGATE",
  COMPLAINTS_RESOLVE: "COMPLAINTS_RESOLVE",
  COMPLAINTS_REOPEN_BOOKING: "COMPLAINTS_REOPEN_BOOKING",

  // Support
  SUPPORT_ACCOUNTS_READ: "SUPPORT_ACCOUNTS_READ",
  SUPPORT_BOOKINGS_READ: "SUPPORT_BOOKINGS_READ",
  SUPPORT_AUDIT_READ: "SUPPORT_AUDIT_READ",

  // Finance (Batch 2D-D read-only + Batch 2D-H operational finance)
  FINANCE_LEDGERS_READ: "FINANCE_LEDGERS_READ",
  FINANCE_SETTLEMENTS_READ: "FINANCE_SETTLEMENTS_READ",
  FINANCE_COMMISSIONS_READ: "FINANCE_COMMISSIONS_READ",
  PAYMENTS_READ: "PAYMENTS_READ",
  PAYMENTS_RECONCILE: "PAYMENTS_RECONCILE",
  REFUNDS_READ: "REFUNDS_READ",
  REFUNDS_APPROVE: "REFUNDS_APPROVE",
  REFUNDS_EXECUTE: "REFUNDS_EXECUTE",
  COMMISSION_READ: "COMMISSION_READ",
  COMMISSION_CONFIGURE: "COMMISSION_CONFIGURE",
  SETTLEMENTS_READ: "SETTLEMENTS_READ",
  SETTLEMENTS_APPROVE: "SETTLEMENTS_APPROVE",
  SETTLEMENTS_PROCESS: "SETTLEMENTS_PROCESS",
  FINANCIAL_ADJUSTMENTS_CREATE: "FINANCIAL_ADJUSTMENTS_CREATE",

  // Hybrid Pricing, Quotations & Marketplace Integrity (Batch 2D-I)
  PRICING_READ: "PRICING_READ",
  PRICING_MANAGE: "PRICING_MANAGE",
  QUOTATIONS_READ: "QUOTATIONS_READ",
  QUOTATIONS_INVESTIGATE: "QUOTATIONS_INVESTIGATE",
  INTEGRITY_REPORTS_READ: "INTEGRITY_REPORTS_READ",
  INTEGRITY_INVESTIGATE: "INTEGRITY_INVESTIGATE",
  INTEGRITY_CASE_ASSIGN: "INTEGRITY_CASE_ASSIGN",
  INTEGRITY_ENFORCE: "INTEGRITY_ENFORCE",
  INTEGRITY_APPEAL_REVIEW: "INTEGRITY_APPEAL_REVIEW",

  // Notification Center & Delivery Operations (Batch 2D-J)
  NOTIFICATIONS_READ: "NOTIFICATIONS_READ",
  NOTIFICATIONS_OPERATIONS_MANAGE: "NOTIFICATIONS_OPERATIONS_MANAGE",
} as const;

export type AdminPermission = (typeof AdminPermission)[keyof typeof AdminPermission];

const ALL_PERMISSIONS = new Set<string>(Object.values(AdminPermission));

/**
 * Centralized, deny-by-default Role-to-Permission Matrix.
 * Aligned with docs/admin/admin-authorization-matrix.md.
 */
export const ROLE_PERMISSIONS: Record<AdminRole, ReadonlySet<AdminPermission>> = {
  [AdminRole.SUPER_ADMIN]: new Set<AdminPermission>(Object.values(AdminPermission)),

  [AdminRole.ADMIN]: new Set<AdminPermission>([
    AdminPermission.ADMIN_SESSIONS_SELF,
    AdminPermission.ADMIN_AUDIT_READ,
    AdminPermission.KYC_QUEUE_READ,
    AdminPermission.KYC_PROVIDER_READ,
    AdminPermission.KYC_DOCUMENT_VIEW,
    AdminPermission.KYC_REVIEW_SUBMIT,
    AdminPermission.KYC_ENDORSE_STAGE1,
    AdminPermission.KYC_REJECT,
    AdminPermission.KYC_ESCALATE,
    AdminPermission.KYC_HISTORY_READ,
    AdminPermission.KYC_LEGAL_HOLD_MANAGE,
    AdminPermission.PROVIDERS_READ,
    AdminPermission.PROVIDERS_SUSPEND,
    AdminPermission.PROVIDERS_REACTIVATE,
    AdminPermission.PROVIDERS_OPERATIONS_MANAGE,
    AdminPermission.PROVIDERS_CATALOGUE_MANAGE,
    AdminPermission.CATALOGUE_READ,
    AdminPermission.CATALOGUE_WRITE,
    AdminPermission.GEOGRAPHY_READ,
    AdminPermission.GEOGRAPHY_WRITE,
    AdminPermission.BOOKINGS_READ,
    AdminPermission.BOOKINGS_ASSIGN,
    AdminPermission.BOOKINGS_REASSIGN,
    AdminPermission.COMPLAINTS_READ,
    AdminPermission.COMPLAINTS_ASSIGN,
    AdminPermission.COMPLAINTS_INVESTIGATE,
    AdminPermission.COMPLAINTS_RESOLVE,
    AdminPermission.COMPLAINTS_REOPEN_BOOKING,
    AdminPermission.SUPPORT_ACCOUNTS_READ,
    AdminPermission.SUPPORT_BOOKINGS_READ,
    AdminPermission.SUPPORT_AUDIT_READ,
    AdminPermission.FINANCE_LEDGERS_READ,
    AdminPermission.FINANCE_SETTLEMENTS_READ,
    AdminPermission.FINANCE_COMMISSIONS_READ,
    AdminPermission.PAYMENTS_READ,
    AdminPermission.PAYMENTS_RECONCILE,
    AdminPermission.REFUNDS_READ,
    AdminPermission.REFUNDS_APPROVE,
    AdminPermission.COMMISSION_READ,
    AdminPermission.SETTLEMENTS_READ,
    AdminPermission.SETTLEMENTS_APPROVE,
    AdminPermission.PRICING_READ,
    AdminPermission.PRICING_MANAGE,
    AdminPermission.QUOTATIONS_READ,
    AdminPermission.QUOTATIONS_INVESTIGATE,
    AdminPermission.INTEGRITY_REPORTS_READ,
    AdminPermission.INTEGRITY_INVESTIGATE,
    AdminPermission.INTEGRITY_CASE_ASSIGN,
    AdminPermission.INTEGRITY_APPEAL_REVIEW,
    AdminPermission.NOTIFICATIONS_READ,
    AdminPermission.NOTIFICATIONS_OPERATIONS_MANAGE,
  ]),

  [AdminRole.KYC_REVIEWER]: new Set<AdminPermission>([
    AdminPermission.ADMIN_SESSIONS_SELF,
    AdminPermission.KYC_QUEUE_READ,
    AdminPermission.KYC_PROVIDER_READ,
    AdminPermission.KYC_DOCUMENT_VIEW,
    AdminPermission.KYC_REVIEW_SUBMIT,
    AdminPermission.KYC_ENDORSE_STAGE1,
    AdminPermission.KYC_REJECT,
    AdminPermission.KYC_ESCALATE,
    AdminPermission.KYC_HISTORY_READ,
    AdminPermission.PROVIDERS_READ,
    AdminPermission.CATALOGUE_READ,
    AdminPermission.GEOGRAPHY_READ,
    AdminPermission.NOTIFICATIONS_READ,
  ]),

  [AdminRole.OPERATIONS_ADMIN]: new Set<AdminPermission>([
    AdminPermission.ADMIN_SESSIONS_SELF,
    AdminPermission.KYC_QUEUE_READ,
    AdminPermission.KYC_PROVIDER_READ,
    AdminPermission.KYC_DOCUMENT_VIEW,
    AdminPermission.KYC_REVIEW_SUBMIT,
    AdminPermission.KYC_DECIDE_STAGE2,
    AdminPermission.KYC_REJECT,
    AdminPermission.KYC_ESCALATE,
    AdminPermission.KYC_HISTORY_READ,
    AdminPermission.PROVIDERS_READ,
    AdminPermission.PROVIDERS_SUSPEND,
    AdminPermission.PROVIDERS_OPERATIONS_MANAGE,
    AdminPermission.PROVIDERS_CATALOGUE_MANAGE,
    AdminPermission.CATALOGUE_READ,
    AdminPermission.CATALOGUE_WRITE,
    AdminPermission.GEOGRAPHY_READ,
    AdminPermission.GEOGRAPHY_WRITE,
    AdminPermission.BOOKINGS_READ,
    AdminPermission.BOOKINGS_ASSIGN,
    AdminPermission.BOOKINGS_REASSIGN,
    AdminPermission.COMPLAINTS_READ,
    AdminPermission.COMPLAINTS_ASSIGN,
    AdminPermission.COMPLAINTS_INVESTIGATE,
    AdminPermission.COMPLAINTS_RESOLVE,
    AdminPermission.COMPLAINTS_REOPEN_BOOKING,
    AdminPermission.SUPPORT_ACCOUNTS_READ,
    AdminPermission.SUPPORT_BOOKINGS_READ,
    AdminPermission.PRICING_READ,
    AdminPermission.QUOTATIONS_READ,
    AdminPermission.QUOTATIONS_INVESTIGATE,
    AdminPermission.INTEGRITY_REPORTS_READ,
    AdminPermission.INTEGRITY_INVESTIGATE,
    AdminPermission.INTEGRITY_CASE_ASSIGN,
    AdminPermission.INTEGRITY_ENFORCE,
    AdminPermission.NOTIFICATIONS_READ,
    AdminPermission.NOTIFICATIONS_OPERATIONS_MANAGE,
  ]),

  [AdminRole.SUPPORT_ADMIN]: new Set<AdminPermission>([
    AdminPermission.ADMIN_SESSIONS_SELF,
    AdminPermission.PROVIDERS_READ,
    AdminPermission.CATALOGUE_READ,
    AdminPermission.GEOGRAPHY_READ,
    AdminPermission.BOOKINGS_READ,
    AdminPermission.COMPLAINTS_READ,
    AdminPermission.COMPLAINTS_INVESTIGATE,
    AdminPermission.SUPPORT_ACCOUNTS_READ,
    AdminPermission.SUPPORT_BOOKINGS_READ,
    AdminPermission.SUPPORT_AUDIT_READ,
    AdminPermission.PRICING_READ,
    AdminPermission.QUOTATIONS_READ,
    AdminPermission.QUOTATIONS_INVESTIGATE,
    AdminPermission.INTEGRITY_REPORTS_READ,
    AdminPermission.INTEGRITY_INVESTIGATE,
    AdminPermission.NOTIFICATIONS_READ,
  ]),

  [AdminRole.FINANCE_ADMIN]: new Set<AdminPermission>([
    AdminPermission.ADMIN_SESSIONS_SELF,
    AdminPermission.BOOKINGS_READ,
    AdminPermission.COMPLAINTS_READ,
    AdminPermission.PRICING_READ,
    AdminPermission.QUOTATIONS_READ,
    AdminPermission.FINANCE_LEDGERS_READ,
    AdminPermission.FINANCE_SETTLEMENTS_READ,
    AdminPermission.FINANCE_COMMISSIONS_READ,
    AdminPermission.PAYMENTS_READ,
    AdminPermission.PAYMENTS_RECONCILE,
    AdminPermission.REFUNDS_READ,
    AdminPermission.REFUNDS_APPROVE,
    AdminPermission.REFUNDS_EXECUTE,
    AdminPermission.COMMISSION_READ,
    AdminPermission.COMMISSION_CONFIGURE,
    AdminPermission.SETTLEMENTS_READ,
    AdminPermission.SETTLEMENTS_APPROVE,
    AdminPermission.SETTLEMENTS_PROCESS,
    AdminPermission.FINANCIAL_ADJUSTMENTS_CREATE,
    AdminPermission.NOTIFICATIONS_READ,
  ]),
};

/**
 * Validate whether a role string is a known AdminRole.
 */
export function isKnownAdminRole(role: unknown): role is AdminRole {
  return typeof role === "string" && Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, role);
}

/**
 * Validate whether a permission string is a known AdminPermission.
 */
export function isKnownAdminPermission(permission: unknown): permission is AdminPermission {
  return typeof permission === "string" && ALL_PERMISSIONS.has(permission);
}

/**
 * Deny-by-default permission check. Rejects unknown roles or permissions.
 */
export function hasAdminPermission(role: unknown, permission: unknown): boolean {
  if (!isKnownAdminRole(role) || !isKnownAdminPermission(permission)) {
    return false;
  }
  return ROLE_PERMISSIONS[role].has(permission);
}

/**
 * Return all granted permissions for a valid AdminRole.
 */
export function getPermissionsForRole(role: AdminRole): AdminPermission[] {
  if (!isKnownAdminRole(role)) {
    return [];
  }
  return Array.from(ROLE_PERMISSIONS[role]);
}

/**
 * Service-level authorization guard: throws 403 FORBIDDEN if actor lacks permission.
 */
export function assertAdminPermission(
  actor: { role: AdminRole },
  permission: AdminPermission
): void {
  if (!hasAdminPermission(actor.role, permission)) {
    throw new AppError(
      `Role ${String(actor.role)} lacks required permission ${permission}.`,
      403,
      "FORBIDDEN"
    );
  }
}

/**
 * Service-level resource guard for admin account state changes (deactivation/reactivation).
 * Blocks self-modification and cross-role escalation.
 */
export function assertCanManageAdminAccount(
  actor: { adminProfileId: string; role: AdminRole },
  target: { id: string; role: AdminRole }
): void {
  assertAdminPermission(actor, AdminPermission.ADMIN_USERS_MANAGE);

  if (actor.adminProfileId === target.id) {
    throw new AppError(
      "Administrators cannot deactivate or reactivate their own account.",
      403,
      "SELF_MODIFICATION_PROHIBITED"
    );
  }

  if (target.role === AdminRole.SUPER_ADMIN) {
    throw new AppError(
      "Modifying SUPER_ADMIN account state requires dual authorization.",
      403,
      "DUAL_AUTHORIZATION_REQUIRED"
    );
  }
}
