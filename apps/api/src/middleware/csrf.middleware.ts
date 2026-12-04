import crypto from "crypto";
import { Request, Response, NextFunction } from "express";
import { env } from "../config/env";
import { sendError } from "../utils/response";

/**
 * Returns the exact list of allowed trusted origins for CORS and CSRF protection.
 * In production: strictly the configured FRONTEND_URL.
 * In development/test: includes local Next.js client origins.
 */
export function getTrustedOrigins(): string[] {
  const configured = env.FRONTEND_URL.replace(/\/$/, "");
  if (env.NODE_ENV === "production") {
    return [configured];
  }
  return [configured, "http://localhost:3000", "http://127.0.0.1:3000"];
}

/**
 * CSRF & Origin Protection Middleware
 * Defends cookie-authenticated, state-changing endpoints against Cross-Site Request Forgery (CSRF).
 * 
 * Enforces:
 * 1. Sec-Fetch-Site metadata check (rejects 'cross-site').
 * 2. Exact Origin / Referer validation against approved trusted origins.
 * 3. Content-Type enforcement (application/json) for non-empty mutation bodies to block simple-request form submissions.
 * 4. Safe allowance for same-origin or non-browser server-to-server calls where Origin is omitted.
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  // Safe HTTP read methods are exempt from CSRF checks
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    return next();
  }

  // 1. Content-Type check for mutation requests
  // Cross-site HTML forms cannot submit application/json without triggering a CORS preflight
  const contentType = req.headers["content-type"];
    const contentLength = req.headers["content-length"];
    const hasPayload =
      (contentLength && parseInt(contentLength, 10) > 0) ||
      (req.body && Object.keys(req.body).length > 0);

    // If a Content-Type is specified on state-changing requests, it must be application/json
    if (contentType && !contentType.toLowerCase().includes("application/json")) {
      sendError(
        res,
        "INVALID_CONTENT_TYPE",
        "State-changing operations require Content-Type: application/json",
        415
      );
      return;
    }

    // If a payload is detected, Content-Type is mandatory
    if (hasPayload && !contentType?.toLowerCase().includes("application/json")) {
      sendError(
        res,
        "INVALID_CONTENT_TYPE",
        "State-changing operations require Content-Type: application/json",
        415
      );
      return;
    }

    // 2. W3C Fetch Metadata check (Sec-Fetch-Site)
    const secFetchSite = req.headers["sec-fetch-site"];
    if (secFetchSite === "cross-site") {
      sendError(
        res,
        "CROSS_SITE_REQUEST_BLOCKED",
        "Cross-site request blocked by CSRF policy.",
        403
      );
      return;
    }

    // 3. Origin & Referer Verification
    const originHeader = req.headers.origin;
    const refererHeader = req.headers.referer;
    let requestOrigin: string | undefined = originHeader;

    if (!requestOrigin && refererHeader) {
      try {
        requestOrigin = new URL(refererHeader).origin;
      } catch {
        sendError(res, "MALFORMED_REFERER", "Malformed Referer header in request.", 400);
        return;
      }
    }

    const trustedOrigins = getTrustedOrigins();

    if (requestOrigin) {
      const cleanOrigin = requestOrigin.replace(/\/$/, "");
      if (!trustedOrigins.includes(cleanOrigin)) {
        sendError(
          res,
          "INVALID_ORIGIN",
          `Untrusted request origin: ${cleanOrigin}. Cross-origin request denied.`,
          403
        );
        return;
      }
    }

    next();
  }

/**
 * Admin Double-Submit CSRF + Origin Protection Middleware
 * Runs standard csrfProtection and additionally enforces X-CSRF-Token matching
 * the __Host-kaamconnect_admin_csrf (or dev equivalent) cookie when present.
 */
export function adminCsrfProtection(req: Request, res: Response, next: NextFunction): void {
  csrfProtection(req, res, () => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      return next();
    }

    const csrfCookie =
      req.cookies?.["__Host-kaamconnect_admin_csrf"] ||
      req.cookies?.["kaamconnect_admin_csrf_dev"];

    if (csrfCookie) {
      const headerToken = req.headers["x-csrf-token"];
      if (typeof headerToken !== "string" || !headerToken) {
        sendError(res, "CSRF_TOKEN_MISSING", "X-CSRF-Token header is required.", 403);
        return;
      }

      const cookieBuf = Buffer.from(csrfCookie, "utf8");
      const headerBuf = Buffer.from(headerToken, "utf8");
      if (
        cookieBuf.length !== headerBuf.length ||
        !crypto.timingSafeEqual(cookieBuf, headerBuf)
      ) {
        sendError(res, "CSRF_TOKEN_INVALID", "Invalid X-CSRF-Token header.", 403);
        return;
      }
    }

    next();
  });
}
