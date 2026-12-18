import { test } from "node:test";
import assert from "node:assert/strict";
import { resendConfigured, sendResendOtp } from "../worker/resend.js";

test("resend configuration and OTP send", async () => {
  assert.equal(resendConfigured({}), false);
  assert.equal(resendConfigured({ RESEND_API_KEY: "re_123" }), false);
  assert.equal(
    resendConfigured({ RESEND_API_KEY: "re_123", EMAIL_FROM: "Runoff <noreply@lemmascript.app>" }),
    true,
  );

  let capturedUrl = "";
  let capturedBody: Record<string, unknown> = {};
  await sendResendOtp(
    { RESEND_API_KEY: "re_test_key", EMAIL_FROM: "Runoff <noreply@lemmascript.app>" },
    "voter@example.edu",
    "654321",
    async (url, init) => {
      capturedUrl = url;
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: "email_456" }), { status: 200 });
    },
  );
  assert.equal(capturedUrl, "https://api.resend.com/emails");
  assert.equal(capturedBody.from, "Runoff <noreply@lemmascript.app>");
  assert.deepEqual(capturedBody.to, ["voter@example.edu"]);
  assert.ok(String(capturedBody.text).includes("654321"));
});
