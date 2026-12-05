import { describe, expect, it } from "vitest";
import { formatPhone, normalizePhone, phonesEqual } from "../src/phone.js";

describe("phone numbers", () => {
  it("normalizes US numbers and compares them", () => {
    expect(normalizePhone("(555) 555-0199")).toBe("+15555550199");
    expect(normalizePhone("+1 555 555 0199")).toBe("+15555550199");
    expect(phonesEqual("5555550199", "+15555550199")).toBe(true);
    expect(formatPhone("+15555550199")).toBe("+1 555 555 0199");
  });

  it("does not treat words or short digit strings as phone numbers", () => {
    expect(normalizePhone("anonymous")).toBeNull();
    expect(normalizePhone("123")).toBeNull();
    expect(phonesEqual("anonymous", "anonymous")).toBe(false);
  });
});
