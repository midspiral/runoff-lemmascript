// Stytch Consumer Email OTP integration via plain `fetch` (zero SDK).
// Two calls:
//   1. POST /v1/otps/email/login_or_create  -> sends 6-digit code, returns `email_id` (`method_id`)
//   2. POST /v1/otps/authenticate           -> verifies `method_id` + `code`, checks verified email matches expectedEmail

export interface StytchConfig {
  STYTCH_PROJECT_ID?: string;
  STYTCH_SECRET?: string;
  STYTCH_ENV?: string;
  STYTCH_API_URL?: string;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Report only fixed diagnostic codes, never credentials or provider messages. */
export function configurationIssue(env: StytchConfig): string | null {
  const project = env.STYTCH_PROJECT_ID?.trim() ?? "";
  const secret = env.STYTCH_SECRET?.trim() ?? "";
  if (!project || !secret) return "missing_credentials";

  const apiUrl = env.STYTCH_API_URL?.trim();
  const mode = env.STYTCH_ENV?.trim() || (apiUrl?.includes("api.stytch.com") ? "live" : "test");
  if (mode !== "test" && mode !== "live") return "invalid_environment";
  if (project.startsWith("project-test-") && mode !== "test") return "test_project_with_live_environment";
  if (project.startsWith("project-live-") && mode !== "live") return "live_project_with_test_environment";
  return null;
}

export function stytchConfigured(env: StytchConfig): boolean {
  return configurationIssue(env) === null;
}

export function stytchBaseUrl(env: StytchConfig): string {
  const custom = env.STYTCH_API_URL?.trim();
  if (custom) return custom.replace(/\/+$/, "");
  return env.STYTCH_ENV?.trim() === "live"
    ? "https://api.stytch.com/v1"
    : "https://test.stytch.com/v1";
}

async function reportFailure(result: Response, operation: string): Promise<void> {
  let errorType = "unknown";
  let requestId = "unknown";
  try {
    const data = (await result.json()) as { error_type?: unknown; request_id?: unknown };
    if (typeof data.error_type === "string" && /^[a-z_]{1,100}$/.test(data.error_type)) {
      errorType = data.error_type;
    }
    if (typeof data.request_id === "string" && /^request-id-(test|live)-[a-f0-9-]{36}$/.test(data.request_id)) {
      requestId = data.request_id;
    }
  } catch {
    // Keep HTTP status only when response body is unreadable.
  }
  console.error("Stytch request failed", { operation, status: result.status, errorType, requestId });
}

async function stytchPost(
  env: StytchConfig,
  path: string,
  body: object,
  fetchFn: FetchLike = fetch,
): Promise<Response> {
  const auth = btoa(`${env.STYTCH_PROJECT_ID?.trim()}:${env.STYTCH_SECRET?.trim()}`);
  return fetchFn(stytchBaseUrl(env) + path, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
}

/** Send a 6-digit email OTP. Returns Stytch's `method_id` (`email_id`) for verification. */
export async function sendEmailOtp(
  env: StytchConfig,
  email: string,
  fetchFn: FetchLike = fetch,
): Promise<{ methodId: string }> {
  const result = await stytchPost(
    env,
    "/otps/email/login_or_create",
    { email, expiration_minutes: 10 },
    fetchFn,
  );
  if (!result.ok) {
    await reportFailure(result, "send_email_otp");
    throw new Error("Could not send verification code.");
  }
  const data = (await result.json()) as { email_id?: unknown; method_id?: unknown };
  const methodId =
    typeof data.email_id === "string" && data.email_id
      ? data.email_id
      : typeof data.method_id === "string" && data.method_id
        ? data.method_id
        : "";
  if (!methodId) {
    throw new Error("Verification provider returned an incomplete response.");
  }
  return { methodId };
}

/**
 * Authenticate a 6-digit email OTP against `methodId`, binding the result to
 * `expectedEmail` (from the browser's signed HttpOnly challenge cookie).
 */
export async function authenticateEmailOtp(
  env: StytchConfig,
  methodId: string,
  code: string,
  expectedEmail: string,
  fetchFn: FetchLike = fetch,
): Promise<{ email: string } | null> {
  const result = await stytchPost(
    env,
    "/otps/authenticate",
    { method_id: methodId, code },
    fetchFn,
  );
  if (!result.ok) {
    await reportFailure(result, "authenticate_email_otp");
    return null;
  }
  const data = (await result.json()) as {
    user?: { emails?: Array<{ email?: string; verified?: boolean }> };
  };
  const target = expectedEmail.trim().toLowerCase();
  const matched = data.user?.emails?.find(
    e => e.verified === true && typeof e.email === "string" && e.email.trim().toLowerCase() === target,
  );
  return matched?.email ? { email: matched.email.trim().toLowerCase() } : null;
}
