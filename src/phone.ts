/**
 * Normalize to E.164 when we can. 10-digit input is treated as a US number,
 * which matches the Twilio setup this project documents. Anything we cannot
 * normalize is returned as null and is never treated as an allowlist hit.
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || /[a-z]/i.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  if (trimmed.startsWith("+") && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return null;
}

export function formatPhone(input: string): string {
  const n = normalizePhone(input);
  if (n && /^\+1\d{10}$/.test(n)) {
    return `+1 ${n.slice(2, 5)} ${n.slice(5, 8)} ${n.slice(8)}`;
  }
  return n ?? input.trim();
}

export function phonesEqual(a: string, b: string): boolean {
  const left = normalizePhone(a);
  const right = normalizePhone(b);
  return left !== null && left === right;
}
