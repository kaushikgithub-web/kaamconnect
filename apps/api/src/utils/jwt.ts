import crypto from "crypto";
import jwt from "jsonwebtoken";
import { AdminRole, UserRole, UserStatus } from "@prisma/client";
import { env } from "../config/env";
import { AppError } from "../types";

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  status: UserStatus;
  sessionId: string;
  tokenVersion: number;
}

export interface DecodedAccessToken extends AccessTokenPayload {
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}

const JWT_ISSUER = "kaamconnect-auth-service";
const JWT_AUDIENCE = "kaamconnect-api";

export function generateAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(
    {
      sub: payload.sub,
      role: payload.role,
      status: payload.status,
      sessionId: payload.sessionId,
      tokenVersion: payload.tokenVersion,
    },
    env.JWT_ACCESS_SECRET,
    {
      expiresIn: env.ACCESS_TOKEN_EXPIRES_IN as jwt.SignOptions["expiresIn"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );
}


export function verifyAccessToken(token: string): DecodedAccessToken {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }) as DecodedAccessToken;

    if (!decoded.sub || !decoded.role || !decoded.sessionId || decoded.tokenVersion === undefined) {
      throw new AppError("Invalid token claims structure", 401, "INVALID_TOKEN_CLAIMS");
    }

    return decoded;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (error instanceof jwt.TokenExpiredError) {
      throw new AppError("Access token has expired", 401, "TOKEN_EXPIRED");
    }
    if (error instanceof jwt.JsonWebTokenError) {
      throw new AppError("Invalid access token signature", 401, "INVALID_TOKEN");
    }
    throw new AppError("Authentication failed", 401, "UNAUTHORIZED");
  }
}

const ADMIN_JWT_ISSUER = "kaamconnect-admin-auth";
const ADMIN_JWT_AUDIENCE = "kaamconnect-admin-api";

export type AdminChallengeTokenType =
  | "admin_mfa_challenge"
  | "admin_mfa_enrollment"
  | "admin_mfa_replace";

export interface AdminAccessTokenPayload {
  sub: string; // User ID
  adminProfileId: string;
  role: AdminRole;
  sessionId: string;
  tokenVersion: number;
  aal: "AAL2" | "AAL3";
}

export interface DecodedAdminAccessToken extends AdminAccessTokenPayload {
  tokenType: "admin_access";
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}

export interface AdminChallengeTokenPayload {
  sub: string;
  adminProfileId: string;
  tokenType: AdminChallengeTokenType;
  sessionId?: string;
  jti?: string;
}

export interface DecodedAdminChallengeToken extends AdminChallengeTokenPayload {
  jti: string;
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}

/**
 * Sign a short-lived admin access JWT (strictly <= 600s / 10m).
 */
export function signAdminAccessToken(payload: AdminAccessTokenPayload): string {
  return jwt.sign(
    {
      sub: payload.sub,
      adminProfileId: payload.adminProfileId,
      role: payload.role,
      sessionId: payload.sessionId,
      tokenVersion: payload.tokenVersion,
      aal: payload.aal,
      tokenType: "admin_access",
    },
    env.ADMIN_JWT_ACCESS_SECRET,
    {
      expiresIn: 600, // Hard 10-minute cap
      issuer: ADMIN_JWT_ISSUER,
      audience: ADMIN_JWT_AUDIENCE,
    }
  );
}

/**
 * Verify and decode an admin access JWT.
 */
export function verifyAdminAccessToken(token: string): DecodedAdminAccessToken {
  try {
    const decoded = jwt.verify(token, env.ADMIN_JWT_ACCESS_SECRET, {
      issuer: ADMIN_JWT_ISSUER,
      audience: ADMIN_JWT_AUDIENCE,
    }) as DecodedAdminAccessToken;

    if (
      decoded.tokenType !== "admin_access" ||
      !decoded.sub ||
      !decoded.adminProfileId ||
      !decoded.role ||
      !decoded.sessionId ||
      decoded.tokenVersion === undefined
    ) {
      throw new AppError("Invalid admin token claims structure", 401, "INVALID_TOKEN_CLAIMS");
    }

    return decoded;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof jwt.TokenExpiredError) {
      throw new AppError("Admin access token has expired", 401, "TOKEN_EXPIRED");
    }
    if (error instanceof jwt.JsonWebTokenError) {
      throw new AppError("Invalid admin access token", 401, "INVALID_TOKEN");
    }
    throw new AppError("Admin authentication failed", 401, "UNAUTHORIZED");
  }
}

const CHALLENGE_TTL_SECONDS: Record<AdminChallengeTokenType, number> = {
  admin_mfa_challenge: 300,   // 5 minutes
  admin_mfa_enrollment: 1800, // 30 minutes
  admin_mfa_replace: 600,     // 10 minutes
};

/**
 * Sign a single-purpose short-lived admin MFA/onboarding/replacement token.
 */
export function signAdminChallengeToken(payload: AdminChallengeTokenPayload): {
  token: string;
  jti: string;
  expiresInSeconds: number;
} {
  const jti = payload.jti || crypto.randomUUID();
  const expiresInSeconds = CHALLENGE_TTL_SECONDS[payload.tokenType];

  const token = jwt.sign(
    {
      sub: payload.sub,
      adminProfileId: payload.adminProfileId,
      tokenType: payload.tokenType,
      ...(payload.sessionId ? { sessionId: payload.sessionId } : {}),
      jti,
    },
    env.ADMIN_JWT_MFA_SECRET,
    {
      expiresIn: expiresInSeconds,
      issuer: ADMIN_JWT_ISSUER,
      audience: ADMIN_JWT_AUDIENCE,
    }
  );

  return { token, jti, expiresInSeconds };
}

/**
 * Verify a short-lived admin challenge token and enforce its exact expected tokenType.
 */
export function verifyAdminChallengeToken(
  token: string,
  expectedType: AdminChallengeTokenType
): DecodedAdminChallengeToken {
  try {
    const decoded = jwt.verify(token, env.ADMIN_JWT_MFA_SECRET, {
      issuer: ADMIN_JWT_ISSUER,
      audience: ADMIN_JWT_AUDIENCE,
    }) as DecodedAdminChallengeToken;

    if (
      decoded.tokenType !== expectedType ||
      !decoded.sub ||
      !decoded.adminProfileId ||
      !decoded.jti
    ) {
      throw new AppError("Invalid challenge token claims", 401, "INVALID_CHALLENGE_TOKEN");
    }

    return decoded;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof jwt.TokenExpiredError) {
      throw new AppError("Challenge token has expired", 401, "CHALLENGE_TOKEN_EXPIRED");
    }
    if (error instanceof jwt.JsonWebTokenError) {
      throw new AppError("Invalid challenge token", 401, "INVALID_CHALLENGE_TOKEN");
    }
    throw new AppError("Challenge verification failed", 401, "UNAUTHORIZED");
  }
}
