export interface HealthResponse {
  success: true;
  name: string;
  status: "healthy";
  environment: string;
  timestamp: string;
  uptime: number;
}

export interface ApiSuccessResponse<T = unknown> {
  success: true;
  data: T;
  message?: string;
  timestamp: string;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
  code?: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[] | unknown;
  };
  timestamp: string;
}

export interface AuthenticatedUser {
  id: string;
  role: import("@prisma/client").UserRole;
  status: import("@prisma/client").UserStatus;
  sessionId: string;
  tokenVersion: number;
}

export interface AuthenticatedAdmin {
  userId: string;
  adminProfileId: string;
  role: import("@prisma/client").AdminRole;
  sessionId: string;
  tokenVersion: number;
  aal: "AAL2" | "AAL3";
  email: string | null;
  fullName: string;
  department: string;
  employeeId: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      admin?: AuthenticatedAdmin;
      provider?: import("@prisma/client").ProviderProfile;
      customer?: import("@prisma/client").CustomerProfile;
    }
  }
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode = 500,
    code = "INTERNAL_SERVER_ERROR",
    isOperational = true,
    details?: unknown
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = isOperational;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
    Error.captureStackTrace(this, this.constructor);
  }
}
