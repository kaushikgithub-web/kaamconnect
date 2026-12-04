import { describe, it, expect, vi, beforeEach } from "vitest";

describe("Frontend Shared Promise Refresh Lock", () => {
  // Standalone model of the frontend refresh lock from apps/web/src/lib/authApi.ts
  let inMemoryAccessToken: string | null = null;
  let activeRefreshPromise: Promise<string | null> | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let fetchMock: any;

  function setInMemoryAccessToken(token: string | null) {
    inMemoryAccessToken = token;
  }

  async function requestTokenRefresh(): Promise<string | null> {
    if (activeRefreshPromise) {
      return activeRefreshPromise;
    }

    activeRefreshPromise = (async () => {
      try {
        const res = await fetchMock("http://localhost:5000/api/v1/auth/refresh", {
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

  beforeEach(() => {
    inMemoryAccessToken = null;
    activeRefreshPromise = null;
  });

  it("should make exactly ONE network refresh request when multiple callers invoke concurrently", async () => {
    let networkCallCount = 0;
    fetchMock = vi.fn().mockImplementation(async () => {
      networkCallCount++;
      // Simulate network latency of 30ms
      await new Promise((resolve) => setTimeout(resolve, 30));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { accessToken: "fresh-jwt-access-token-12345", expiresIn: 900 },
        }),
      };
    });

    // Launch 5 concurrent callers simultaneously
    const results = await Promise.all([
      requestTokenRefresh(),
      requestTokenRefresh(),
      requestTokenRefresh(),
      requestTokenRefresh(),
      requestTokenRefresh(),
    ]);

    // EXACTLY ONE network call must have occurred
    expect(networkCallCount).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // ALL 5 callers must receive the exact same fresh access token
    results.forEach((token) => {
      expect(token).toBe("fresh-jwt-access-token-12345");
    });

    // In-memory token is updated
    expect(inMemoryAccessToken).toBe("fresh-jwt-access-token-12345");

    // The shared promise is safely cleared after completion
    expect(activeRefreshPromise).toBeNull();
  });

  it("should safely handle refresh failure, clear token, and allow subsequent retry without infinite loops", async () => {
    let networkCallCount = 0;
    fetchMock = vi.fn().mockImplementation(async () => {
      networkCallCount++;
      return {
        ok: false,
        status: 401,
        json: async () => ({
          success: false,
          error: { code: "REFRESH_TOKEN_EXPIRED", message: "Session expired" },
        }),
      };
    });

    inMemoryAccessToken = "stale-access-token";

    // Launch 3 simultaneous callers on an expired session
    const results = await Promise.all([
      requestTokenRefresh(),
      requestTokenRefresh(),
      requestTokenRefresh(),
    ]);

    // Exactly one network call made
    expect(networkCallCount).toBe(1);

    // All callers receive null (triggering re-authentication flow)
    results.forEach((token) => {
      expect(token).toBeNull();
    });

    // Stale token cleared to null
    expect(inMemoryAccessToken).toBeNull();

    // Lock safely cleared in finally block
    expect(activeRefreshPromise).toBeNull();
  });
});
