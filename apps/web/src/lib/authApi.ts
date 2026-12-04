/**
 * KaamConnect Frontend Authentication Client
 * Connects Next.js client components to backend /api/v1/auth endpoints.
 * In-memory access token storage (never localStorage).
 * Automatic silent refresh token rotation via httpOnly secure cookies.
 */

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api/v1";

// In-memory access token cache
let inMemoryAccessToken: string | null = null;

// Shared Promise-based refresh lock
// Ensures only ONE network request is made to /auth/refresh at any time,
// while all concurrent callers await the same Promise.
let activeRefreshPromise: Promise<string | null> | null = null;

export function setInMemoryAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getInMemoryAccessToken(): string | null {
  return inMemoryAccessToken;
}

/**
 * Dedicated Promise-based refresh lock.
 * - The first caller initiates the HTTP request.
 * - All simultaneous callers await the same shared Promise.
 * - Safely clears the active promise in finally to prevent deadlocks.
 * - On failure, resets token cache to prompt clean re-authentication.
 */
export async function requestTokenRefresh(): Promise<string | null> {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  activeRefreshPromise = (async () => {
    try {
      const url = `${API_BASE_URL}/auth/refresh`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      });

      if (!res.ok) {
        setInMemoryAccessToken(null);
        return null;
      }

      const json = await res.json();
      if (json.success && json.data?.accessToken) {
        setInMemoryAccessToken(json.data.accessToken);
        return json.data.accessToken;
      }

      setInMemoryAccessToken(null);
      return null;
    } catch {
      setInMemoryAccessToken(null);
      return null;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  message?: string;
  error?: {
    code: string;
    message: string;
    details?: any;
  };
  timestamp: string;
}

/**
 * Standard fetch wrapper with automatic Bearer token injection & silent refresh
 */
export async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<ApiEnvelope<T>> {
  const url = `${API_BASE_URL}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  if (inMemoryAccessToken) {
    headers["Authorization"] = `Bearer ${inMemoryAccessToken}`;
  }

  const fetchOptions: RequestInit = {
    ...options,
    headers,
    credentials: "include", // Essential for httpOnly refresh cookies
  };

  try {
    const response = await fetch(url, fetchOptions);
    const data: ApiEnvelope<T> = await response.json().catch(() => ({
      success: false,
      data: null as any,
      error: { code: "HTTP_ERROR", message: `Request failed with HTTP ${response.status}` },
      timestamp: new Date().toISOString(),
    }));

    // If 401 Unauthorized and not already an auth endpoint, attempt refresh through shared Promise lock
    const isAuthEndpoint =
      endpoint.includes("/auth/refresh") ||
      endpoint.includes("/auth/login") ||
      endpoint.includes("/auth/register") ||
      endpoint.includes("/auth/verify-otp");

    // Guard against infinite refresh loops
    const isRetry = Boolean((options as RequestInit & { _isRetry?: boolean })._isRetry);

    if (response.status === 401 && !isAuthEndpoint && !isRetry) {
      const freshToken = await requestTokenRefresh();
      if (freshToken) {
        headers["Authorization"] = `Bearer ${freshToken}`;
        const retryOptions: RequestInit & { _isRetry?: boolean } = {
          ...fetchOptions,
          headers,
          _isRetry: true,
        };
        const retryRes = await fetch(url, retryOptions as RequestInit);
        return await retryRes.json().catch(() => ({
          success: false,
          data: null as any,
          error: { code: "HTTP_ERROR", message: `Retry failed with HTTP ${retryRes.status}` },
          timestamp: new Date().toISOString(),
        }));
      } else {
        // Refresh failed (e.g. session expired or revoked); return 401 without looping
        return data;
      }
    }

    return data;
  } catch (err: any) {
    return {
      success: false,
      data: null as any,
      error: {
        code: "NETWORK_ERROR",
        message: err.message || "Failed to communicate with authentication service.",
      },
      timestamp: new Date().toISOString(),
    };
  }
}

export const authApi = {
  /**
   * Register customer (step 1)
   */
  async register(payload: {
    fullName: string;
    phone: string;
    password: string;
    email?: string;
    preferredLanguage?: string;
  }) {
    return apiRequest<{
      userId: string;
      phone: string;
      status: string;
      cooldownSeconds: number;
    }>("/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  /**
   * Verify registration OTP (step 2)
   */
  async verifyOtp(payload: { phone: string; otp: string; purpose: string }) {
    const res = await apiRequest<{
      accessToken: string;
      expiresIn: number;
      user: any;
    }>("/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (res.success && res.data?.accessToken) {
      setInMemoryAccessToken(res.data.accessToken);
    }
    return res;
  },

  /**
   * Resend OTP
   */
  async resendOtp(payload: { phone: string; purpose: string }) {
    return apiRequest<{
      phone: string;
      cooldownSeconds: number;
      resendsRemaining: number;
    }>("/auth/resend-otp", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  /**
   * Password login
   */
  async login(payload: { phone: string; password: string; rememberMe?: boolean }) {
    const res = await apiRequest<{
      accessToken: string;
      expiresIn: number;
      user: any;
    }>("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (res.success && res.data?.accessToken) {
      setInMemoryAccessToken(res.data.accessToken);
    }
    return res;
  },

  /**
   * Request passwordless login OTP
   */
  async requestLoginOtp(phone: string) {
    return apiRequest<{ phone: string; cooldownSeconds: number }>(
      "/auth/login/otp-request",
      {
        method: "POST",
        body: JSON.stringify({ phone }),
      }
    );
  },

  /**
   * Verify passwordless login OTP
   */
  async verifyLoginOtp(payload: { phone: string; otp: string }) {
    const res = await apiRequest<{
      accessToken: string;
      expiresIn: number;
      user: any;
    }>("/auth/login/otp-verify", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (res.success && res.data?.accessToken) {
      setInMemoryAccessToken(res.data.accessToken);
    }
    return res;
  },

  /**
   * Refresh access token using httpOnly cookie via shared Promise lock
   */
  async refresh() {
    const token = await requestTokenRefresh();
    if (token) {
      return {
        success: true,
        data: { accessToken: token, expiresIn: 900 },
        timestamp: new Date().toISOString(),
      };
    }
    return {
      success: false,
      data: null as any,
      error: { code: "REFRESH_FAILED", message: "Failed to refresh session." },
      timestamp: new Date().toISOString(),
    };
  },

  /**
   * Logout from current device
   */
  async logout() {
    const res = await apiRequest<null>("/auth/logout", {
      method: "POST",
    });
    setInMemoryAccessToken(null);
    return res;
  },

  /**
   * Logout from all devices
   */
  async logoutAll() {
    const res = await apiRequest<null>("/auth/logout-all", {
      method: "POST",
    });
    setInMemoryAccessToken(null);
    return res;
  },

  /**
   * Get current authenticated user
   */
  async getMe() {
    return apiRequest<any>("/auth/me", {
      method: "GET",
    });
  },

  /**
   * Forgot password request
   */
  async forgotPassword(phone: string) {
    return apiRequest<{ cooldownSeconds: number }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ phone }),
    });
  },

  /**
   * Reset password with OTP
   */
  async resetPassword(payload: { phone: string; otp: string; newPassword: string }) {
    return apiRequest<null>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  /**
   * Authenticated change password
   */
  async changePassword(payload: { currentPassword: string; newPassword: string }) {
    return apiRequest<null>("/auth/change-password", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
};
