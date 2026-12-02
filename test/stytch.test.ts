import { test } from "node:test";
import assert from "node:assert/strict";
import {
  authenticateEmailOtp,
  configurationIssue,
  sendEmailOtp,
  stytchBaseUrl,
  stytchConfigured,
  type FetchLike,
} from "../worker/stytch.js";

test("stytch configurationIssue detects missing creds and test/live mismatches", () => {
  assert.equal(configurationIssue({}), "missing_credentials");
  assert.equal(
    configurationIssue({
      STYTCH_PROJECT_ID: "project-test-123",
      STYTCH_SECRET: "secret-test-abc",
      STYTCH_ENV: "live",
    }),
    "test_project_with_live_environment",
  );
  assert.equal(
    configurationIssue({
      STYTCH_PROJECT_ID: "project-live-123",
      STYTCH_SECRET: "secret-live-abc",
      STYTCH_ENV: "test",
    }),
    "live_project_with_test_environment",
  );
  assert.equal(
    stytchConfigured({
      STYTCH_PROJECT_ID: "project-test-123",
      STYTCH_SECRET: "secret-test-abc",
      STYTCH_ENV: "test",
    }),
    true,
  );
  assert.equal(
    stytchBaseUrl({ STYTCH_ENV: "live" }),
    "https://api.stytch.com/v1",
  );
  assert.equal(
    stytchBaseUrl({ STYTCH_ENV: "test" }),
    "https://test.stytch.com/v1",
  );
});

test("sendEmailOtp and authenticateEmailOtp call Consumer Email OTP endpoints and bind expectedEmail", async () => {
  const calls: Array<{ url: string; headers: HeadersInit | undefined; body: Record<string, unknown> }> = [];
  const fakeFetch: FetchLike = async (url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ url, headers: init?.headers, body });
    if (url.endsWith("/otps/email/login_or_create")) {
      return new Response(
        JSON.stringify({ email_id: "email-test-42", method_id: "email-test-42" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.endsWith("/otps/authenticate")) {
      if (body.code === "654321" && body.method_id === "email-test-42") {
        return new Response(
          JSON.stringify({
            user_id: "user-test-1",
            user: { emails: [{ email: "Alice@Example.com", verified: true }] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error_type: "otp_code_not_found" }), { status: 401 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const cfg = {
    STYTCH_PROJECT_ID: "project-test-123",
    STYTCH_SECRET: "secret-test-abc",
    STYTCH_ENV: "test",
  };

  const sent = await sendEmailOtp(cfg, "alice@example.com", fakeFetch);
  assert.equal(sent.methodId, "email-test-42");
  assert.equal(calls[0].url, "https://test.stytch.com/v1/otps/email/login_or_create");
  assert.equal(calls[0].body.email, "alice@example.com");
  assert.equal(calls[0].body.expiration_minutes, 10);

  // Matching expected email succeeds (lowercased)
  const ok = await authenticateEmailOtp(cfg, sent.methodId, "654321", "alice@example.com", fakeFetch);
  assert.deepEqual(ok, { email: "alice@example.com" });

  // Mismatched expected email (login CSRF / cookie mismatch) rejected!
  const wrongEmail = await authenticateEmailOtp(cfg, sent.methodId, "654321", "bob@example.com", fakeFetch);
  assert.equal(wrongEmail, null);

  // Wrong code rejected!
  const wrongCode = await authenticateEmailOtp(cfg, sent.methodId, "000000", "alice@example.com", fakeFetch);
  assert.equal(wrongCode, null);
});
