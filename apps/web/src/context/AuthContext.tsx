"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import { authApi } from "@/lib/authApi";
import { getDemoProfile, saveDemoProfile } from "@/lib/storage";

export interface AuthUser {
  id: string;
  fullName: string;
  phone: string;
  email?: string;
  role?: string;
  status?: string;
  isPhoneVerified?: boolean;
}

export interface AuthResponseResult {
  success: boolean;
  error?: string;
  code?: string;
  cooldownSeconds?: number;
  attemptsRemaining?: number;
}

interface AuthContextType {
  isLoggedIn: boolean;
  user: AuthUser | null;
  isLoading: boolean;
  login: (
    phone: string,
    password?: string,
    rememberMe?: boolean
  ) => Promise<AuthResponseResult>;
  requestLoginOtp: (phone: string) => Promise<AuthResponseResult>;
  loginWithOtp: (phone: string, otp: string) => Promise<AuthResponseResult>;
  register: (data: {
    fullName: string;
    phone: string;
    password?: string;
    email?: string;
    preferredLanguage?: string;
  }) => Promise<AuthResponseResult>;
  verifyOtp: (
    phone: string,
    otp: string,
    purpose?: string
  ) => Promise<AuthResponseResult>;
  resendOtp: (phone: string, purpose?: string) => Promise<AuthResponseResult>;
  forgotPassword: (phone: string) => Promise<AuthResponseResult>;
  resetPassword: (
    phone: string,
    otp: string,
    newPassword: string
  ) => Promise<AuthResponseResult>;
  changePassword: (
    currentPassword: string,
    newPassword: string
  ) => Promise<AuthResponseResult>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
}

const AUTH_SESSION_KEY = "kaamconnect_demo_auth_session";

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Initialize session: Attempt backend verification first; fallback to stored session / demo
  useEffect(() => {
    let isMounted = true;

    async function initAuth() {
      try {
        // 1. Check if backend session is active via silent refresh / me
        const meRes = await authApi.getMe();
        if (isMounted && meRes.success && meRes.data) {
          const u = meRes.data;
          const authUser: AuthUser = {
            id: u.id,
            fullName: u.customerProfile?.fullName || u.phone,
            phone: u.phone,
            email: u.email || "",
            role: u.role,
            status: u.status,
            isPhoneVerified: u.isPhoneVerified,
          };
          setUser(authUser);
          setIsLoggedIn(true);
          setIsLoading(false);
          return;
        }
      } catch {
        // Backend offline or no active backend session
      }

      // 2. Fallback to local demo session to preserve customer preview if offline
      if (!isMounted) return;
      try {
        if (typeof window !== "undefined") {
          const raw = window.localStorage.getItem(AUTH_SESSION_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed.isLoggedIn === "boolean") {
              if (!parsed.isLoggedIn) {
                setIsLoggedIn(false);
                setUser(null);
                setIsLoading(false);
                return;
              }
              if (parsed.isLoggedIn && parsed.user) {
                setUser(parsed.user);
                setIsLoggedIn(true);
                setIsLoading(false);
                return;
              }
            }
          }
        }
      } catch {
        // Storage safe fallback
      }

      // 3. Default demo profile initialization
      const profile = getDemoProfile();
      const defaultUser: AuthUser = {
        id: profile.id || "cust-1",
        fullName: profile.fullName || "Dr. Rajeshwar Saxena",
        phone: profile.phone || "9811122334",
        email: profile.email || "",
      };
      setUser(defaultUser);
      setIsLoggedIn(true);
      setIsLoading(false);
    }

    initAuth();

    return () => {
      isMounted = false;
    };
  }, []);

  /**
   * Password Login
   */
  const login = async (
    phone: string,
    password?: string,
    rememberMe = true
  ): Promise<AuthResponseResult> => {
    setIsLoading(true);
    const cleanPhone = phone.replace(/\D/g, "");

    // 1. Attempt Real Backend Login if password provided
    if (password) {
      try {
        const res = await authApi.login({
          phone: cleanPhone,
          password,
          rememberMe,
        });

        if (res.success && res.data) {
          const u = res.data.user;
          const authUser: AuthUser = {
            id: u.id,
            fullName: u.profile?.fullName || u.phone,
            phone: u.phone,
            email: u.email || "",
            role: u.role,
            status: u.status,
            isPhoneVerified: u.isPhoneVerified,
          };

          setUser(authUser);
          setIsLoggedIn(true);
          setIsLoading(false);

          // Update demo profile metadata without destroying bookings
          saveDemoProfile({
            fullName: authUser.fullName,
            phone: authUser.phone,
            email: authUser.email,
          });

          // Sync session flag (NEVER store tokens or passwords in localStorage)
          if (typeof window !== "undefined") {
            window.localStorage.setItem(
              AUTH_SESSION_KEY,
              JSON.stringify({
                isLoggedIn: true,
                user: authUser,
                signedInAt: new Date().toISOString(),
              })
            );
          }

          return { success: true };
        } else if (res.error) {
          setIsLoading(false);
          return {
            success: false,
            error: res.error.message,
            code: res.error.code,
          };
        }
      } catch {
        // Fallback to local demo mode if backend unreachable
      }
    }

    // 2. Demo fallback if backend is offline or demo login triggered
    await new Promise((resolve) => setTimeout(resolve, 350));
    const profile = getDemoProfile();
    const demoUser: AuthUser = {
      id: profile.id || "cust-1",
      fullName:
        cleanPhone === profile.phone.replace(/\D/g, "")
          ? profile.fullName
          : "Dr. Rajeshwar Saxena",
      phone: cleanPhone,
      email: profile.email || "",
    };

    setUser(demoUser);
    setIsLoggedIn(true);
    setIsLoading(false);

    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        AUTH_SESSION_KEY,
        JSON.stringify({
          isLoggedIn: true,
          user: demoUser,
          signedInAt: new Date().toISOString(),
        })
      );
    }

    return { success: true };
  };

  /**
   * Request Passwordless Login OTP
   */
  const requestLoginOtp = async (phone: string): Promise<AuthResponseResult> => {
    try {
      const res = await authApi.requestLoginOtp(phone);
      if (res.success) {
        return {
          success: true,
          cooldownSeconds: res.data?.cooldownSeconds || 60,
        };
      }
      return {
        success: false,
        error: res.error?.message || "Failed to request OTP",
      };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  };

  /**
   * Verify Passwordless Login OTP
   */
  const loginWithOtp = async (
    phone: string,
    otp: string
  ): Promise<AuthResponseResult> => {
    setIsLoading(true);
    try {
      const res = await authApi.verifyLoginOtp({ phone, otp });
      if (res.success && res.data) {
        const u = res.data.user;
        const authUser: AuthUser = {
          id: u.id,
          fullName: u.profile?.fullName || u.phone,
          phone: u.phone,
          email: u.email || "",
          role: u.role,
          status: u.status,
          isPhoneVerified: u.isPhoneVerified,
        };

        setUser(authUser);
        setIsLoggedIn(true);
        setIsLoading(false);

        if (typeof window !== "undefined") {
          window.localStorage.setItem(
            AUTH_SESSION_KEY,
            JSON.stringify({
              isLoggedIn: true,
              user: authUser,
              signedInAt: new Date().toISOString(),
            })
          );
        }

        return { success: true };
      }
      setIsLoading(false);
      return {
        success: false,
        error: res.error?.message || "Invalid OTP code",
        code: res.error?.code,
      };
    } catch (err: any) {
      setIsLoading(false);
      return { success: false, error: err.message };
    }
  };

  /**
   * Customer Registration (Step 1)
   */
  const register = async (data: {
    fullName: string;
    phone: string;
    password?: string;
    email?: string;
    preferredLanguage?: string;
  }): Promise<AuthResponseResult> => {
    setIsLoading(true);
    const cleanPhone = data.phone.replace(/\D/g, "");

    // 1. Attempt backend registration
    if (data.password) {
      try {
        const res = await authApi.register({
          fullName: data.fullName.trim(),
          phone: cleanPhone,
          password: data.password,
          email: data.email?.trim() || undefined,
          preferredLanguage: data.preferredLanguage || "hi",
        });

        setIsLoading(false);
        if (res.success) {
          return {
            success: true,
            cooldownSeconds: res.data?.cooldownSeconds || 60,
          };
        }
        return {
          success: false,
          error: res.error?.message || "Registration failed",
          code: res.error?.code,
        };
      } catch {
        // Fallback
      }
    }

    // 2. Demo fallback
    await new Promise((resolve) => setTimeout(resolve, 350));
    saveDemoProfile({
      fullName: data.fullName.trim(),
      phone: cleanPhone,
      email: data.email?.trim() || undefined,
    });

    const demoUser: AuthUser = {
      id: `cust-${Date.now()}`,
      fullName: data.fullName.trim(),
      phone: cleanPhone,
      email: data.email?.trim() || "",
    };

    setUser(demoUser);
    setIsLoggedIn(true);
    setIsLoading(false);

    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        AUTH_SESSION_KEY,
        JSON.stringify({
          isLoggedIn: true,
          user: demoUser,
          signedInAt: new Date().toISOString(),
        })
      );
    }

    return { success: true };
  };

  /**
   * Verify Registration OTP (Step 2)
   */
  const verifyOtp = async (
    phone: string,
    otp: string,
    purpose = "CUSTOMER_REGISTRATION"
  ): Promise<AuthResponseResult> => {
    setIsLoading(true);
    try {
      const res = await authApi.verifyOtp({ phone, otp, purpose });
      setIsLoading(false);

      if (res.success && res.data) {
        const u = res.data.user;
        const authUser: AuthUser = {
          id: u.id,
          fullName: u.profile?.fullName || u.phone,
          phone: u.phone,
          email: u.email || "",
          role: u.role,
          status: u.status,
          isPhoneVerified: u.isPhoneVerified,
        };

        setUser(authUser);
        setIsLoggedIn(true);

        saveDemoProfile({
          fullName: authUser.fullName,
          phone: authUser.phone,
          email: authUser.email,
        });

        if (typeof window !== "undefined") {
          window.localStorage.setItem(
            AUTH_SESSION_KEY,
            JSON.stringify({
              isLoggedIn: true,
              user: authUser,
              signedInAt: new Date().toISOString(),
            })
          );
        }

        return { success: true };
      }

      return {
        success: false,
        error: res.error?.message || "Invalid OTP code",
        code: res.error?.code,
        attemptsRemaining: res.error?.details?.attemptsRemaining,
      };
    } catch (err: any) {
      setIsLoading(false);
      return { success: false, error: err.message };
    }
  };

  /**
   * Resend Verification OTP
   */
  const resendOtp = async (
    phone: string,
    purpose = "CUSTOMER_REGISTRATION"
  ): Promise<AuthResponseResult> => {
    try {
      const res = await authApi.resendOtp({ phone, purpose });
      if (res.success) {
        return {
          success: true,
          cooldownSeconds: res.data?.cooldownSeconds || 60,
        };
      }
      return {
        success: false,
        error: res.error?.message || "Failed to resend OTP",
        code: res.error?.code,
      };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  };

  /**
   * Forgot Password Request
   */
  const forgotPassword = async (phone: string): Promise<AuthResponseResult> => {
    try {
      const res = await authApi.forgotPassword(phone);
      if (res.success) {
        return {
          success: true,
          cooldownSeconds: res.data?.cooldownSeconds || 60,
        };
      }
      return {
        success: false,
        error: res.error?.message || "Failed to request password reset",
      };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  };

  /**
   * Reset Password with OTP
   */
  const resetPassword = async (
    phone: string,
    otp: string,
    newPassword: string
  ): Promise<AuthResponseResult> => {
    setIsLoading(true);
    try {
      const res = await authApi.resetPassword({ phone, otp, newPassword });
      setIsLoading(false);
      if (res.success) {
        return { success: true };
      }
      return {
        success: false,
        error: res.error?.message || "Failed to reset password",
        code: res.error?.code,
      };
    } catch (err: any) {
      setIsLoading(false);
      return { success: false, error: err.message };
    }
  };

  /**
   * Change Password
   */
  const changePassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<AuthResponseResult> => {
    setIsLoading(true);
    try {
      const res = await authApi.changePassword({ currentPassword, newPassword });
      setIsLoading(false);
      if (res.success) {
        return { success: true };
      }
      return {
        success: false,
        error: res.error?.message || "Failed to update password",
      };
    } catch (err: any) {
      setIsLoading(false);
      return { success: false, error: err.message };
    }
  };

  /**
   * Single Device Logout
   */
  const logout = async () => {
    try {
      await authApi.logout();
    } catch {
      // Ignore network errors on logout
    }

    setIsLoggedIn(false);
    setUser(null);

    // CRITICAL SECURITY & DATA PRESERVATION RULE:
    // Only update/clear the demo session state.
    // NEVER delete or clear bookings, addresses, or payment methods!
    try {
      if (typeof window !== "undefined") {
        window.localStorage.setItem(
          AUTH_SESSION_KEY,
          JSON.stringify({
            isLoggedIn: false,
            signedOutAt: new Date().toISOString(),
          })
        );
      }
    } catch {
      // Storage safe fallback
    }
  };

  /**
   * Logout from all devices
   */
  const logoutAll = async () => {
    try {
      await authApi.logoutAll();
    } catch {
      // Ignore network errors
    }

    setIsLoggedIn(false);
    setUser(null);

    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        AUTH_SESSION_KEY,
        JSON.stringify({
          isLoggedIn: false,
          signedOutAt: new Date().toISOString(),
        })
      );
    }
  };

  return (
    <AuthContext.Provider
      value={{
        isLoggedIn,
        user,
        isLoading,
        login,
        requestLoginOtp,
        loginWithOtp,
        register,
        verifyOtp,
        resendOtp,
        forgotPassword,
        resetPassword,
        changePassword,
        logout,
        logoutAll,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
