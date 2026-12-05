import crypto from "node:crypto";

/**
 * Twilio signs webhooks with HMAC-SHA1 over the full URL plus the POST fields
 * sorted by name. See https://www.twilio.com/docs/usage/security#validating-requests
 */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const keys = Object.keys(params).sort();
  let payload = url;
  for (const key of keys) payload += key + params[key];
  return crypto.createHmac("sha1", authToken).update(Buffer.from(payload, "utf8")).digest("base64");
}

export function validTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  signature: string | undefined,
): boolean {
  if (!signature) return false;
  const expected = twilioSignature(authToken, url, params);
  const left = Buffer.from(expected);
  const right = Buffer.from(signature);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}
