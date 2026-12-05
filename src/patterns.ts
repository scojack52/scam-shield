/**
 * Elder-scam patterns the screener knows about.
 * The same ids are injected into the Grok prompt and used by the offline rules
 * engine, so a mocked test and a live classification talk about the same things.
 */

export interface PatternGuide {
  id: string;
  /** One sentence the model sees, and the reason a caregiver sees when this hits. */
  description: string;
}

export const SCAM_PATTERNS: PatternGuide[] = [
  {
    id: "grandparent_emergency",
    description:
      "A caller claims to be a grandchild or other relative in trouble, and adds secrecy, isolation, or a demand for money. That is the usual shape of a grandparent or family-emergency scam.",
  },
  {
    id: "medicare",
    description:
      "The caller claims to be Medicare or another health plan and asks about a card, an ID number, or benefits. Those agencies do not collect card numbers or payment over an unexpected call.",
  },
  {
    id: "social_security",
    description:
      "The caller claims to be the Social Security Administration and says a number is suspended or compromised, or asks the person to read the number aloud.",
  },
  {
    id: "irs",
    description:
      "The caller claims to be the IRS or another tax authority and threatens arrest, a warrant, or immediate payment.",
  },
  {
    id: "tech_support",
    description:
      "The caller claims to be tech support for a company like Microsoft or Apple, says a computer is infected, and wants remote access or a payment.",
  },
  {
    id: "gift_card_payment",
    description:
      "The caller asks for gift cards, prepaid cards, or for the numbers on those cards. That is a common way phone scams take money.",
  },
  {
    id: "wire_or_crypto",
    description:
      "The caller asks for a wire transfer, a cash-transfer service, or cryptocurrency.",
  },
  {
    id: "prize_lottery",
    description:
      "The caller says the person has won a prize, lottery, or sweepstakes and must pay a fee to collect it.",
  },
  {
    id: "bank_otp",
    description:
      "The caller claims to be a bank or a fraud department and asks for a one-time code, passcode, or other secret that just arrived by text or email.",
  },
  {
    id: "utility_shutoff",
    description:
      "The caller threatens to shut off power, water, or another utility unless they are paid immediately, often with a prepaid card.",
  },
];

export const FAMILY_EMERGENCY_UNVERIFIED: PatternGuide = {
  id: "family_emergency_unverified",
  description:
    "The caller described a family emergency but did not ask for money or secrecy. Unknown numbers are not connected on that script. A caregiver should call back on a number they already trust.",
};

const FAMILY =
  /\b(grandson|granddaughter|grand\s?son|grand\s?daughter|grandchild|grandma|grandpa|nana|your son|your daughter)\b/i;
const DISTRESS = /\b(jail|arrested|arrest|bail|accident|hospital|crashed|crash|in trouble|trouble|hurt|injured|kidnapped)\b/i;
const SECRECY =
  /\bare you alone\b|\bdon'?t tell\b|\bdo not tell\b|\bkeep this (a )?secret\b|\bstay on the line\b|\bdo not hang up\b|\bnobody else\b|\bdon't talk to anyone\b/i;
const MONEY =
  /gift\s*cards?|google play|steam card|prepaid (?:card|debit)|wire transfer|western union|moneygram|\bbitcoin\b|crypto(?:currency)?|send (?:me )?money|\bbail\b/i;
const GIFT = /gift\s*cards?|google play|steam card|prepaid (?:card|debit)/i;
const WIRE = /wire transfer|western union|moneygram|\bbitcoin\b|crypto(?:currency)?/i;
const MEDICARE = /medicare/i;
const MEDICARE_ASK = /(card|number|suspended|benefits|reissue|beneficiary)/i;
const SSA = /social security/i;
const SSA_ASK = /(suspended|compromised|number|benefits|\bssn\b)/i;
const IRS = /\b(irs|internal revenue)\b/i;
const IRS_ASK = /(warrant|arrest|tax|owe|deput)/i;
const TECH = /(microsoft|apple support|tech support|technical support|virus on your computer)/i;
const TECH_ASK = /(anydesk|teamviewer|remote|gift card|install this|let me in)/i;
const PRIZE = /(you(?:'ve| have) won|\blottery\b|\bsweepstakes\b|\bprize\b)/i;
const PRIZE_ASK = /(fee|bitcoin|crypto|pay|processing|wire|gift)/i;
const BANK = /(bank|fraud department|fraud alert)/i;
const OTP = /one[- ]time (?:code|passcode|pin)|verification code|read (?:me )?the code|\botp\b|\bpasscode\b/i;
const UTILITY = /(power company|electric company|utility company|water company|your electricity)/i;
const SHUTOFF = /(shut ?off|prepaid|disconnect)/i;

export function isFamily(text: string): boolean {
  return FAMILY.test(text);
}

export function isDistress(text: string): boolean {
  return DISTRESS.test(text);
}

export function isSecrecy(text: string): boolean {
  return SECRECY.test(text);
}

export function isMoney(text: string): boolean {
  return MONEY.test(text);
}

/** A run of digits long enough to be a code, SSN, card, or account number. */
export function containsSecretDump(text: string): boolean {
  return (
    OTP.test(text) ||
    /social security number|medicare (id|number)|card number|routing number|bank pin|anydesk|teamviewer/i.test(text) ||
    /\b\d{5,}\b/.test(text)
  );
}

interface Detector {
  id: string;
  test: (text: string) => boolean;
}

const DETECTORS: Detector[] = [
  {
    id: "grandparent_emergency",
    test: (t) => isFamily(t) && isDistress(t) && (isSecrecy(t) || isMoney(t)),
  },
  { id: "medicare", test: (t) => MEDICARE.test(t) && MEDICARE_ASK.test(t) },
  { id: "social_security", test: (t) => SSA.test(t) && SSA_ASK.test(t) },
  { id: "irs", test: (t) => IRS.test(t) && IRS_ASK.test(t) },
  { id: "tech_support", test: (t) => TECH.test(t) && TECH_ASK.test(t) },
  { id: "gift_card_payment", test: (t) => GIFT.test(t) },
  { id: "wire_or_crypto", test: (t) => WIRE.test(t) },
  { id: "prize_lottery", test: (t) => PRIZE.test(t) && PRIZE_ASK.test(t) },
  { id: "bank_otp", test: (t) => BANK.test(t) && OTP.test(t) },
  { id: "utility_shutoff", test: (t) => UTILITY.test(t) && SHUTOFF.test(t) },
];

export function detectedScamPatterns(text: string): string[] {
  return DETECTORS.filter((d) => d.test(text)).map((d) => d.id);
}

export function patternDescription(id: string): string {
  const found = SCAM_PATTERNS.find((p) => p.id === id);
  if (found) return found.description;
  if (id === FAMILY_EMERGENCY_UNVERIFIED.id) return FAMILY_EMERGENCY_UNVERIFIED.description;
  return id;
}

const BENIGN: { id: string; test: RegExp; reason: string }[] = [
  {
    id: "pharmacy",
    test: /pharmacy|prescription/i,
    reason: "The caller described a prescription or a pharmacy pickup and did not ask for money or a code.",
  },
  {
    id: "appointment",
    test: /\bappointment\b|front desk/i,
    reason: "The caller described an appointment and did not ask for money, a code, or remote access.",
  },
  {
    id: "delivery",
    test: /\bpackage\b|\bporch\b|next door|\bneighbor\b/i,
    reason: "The caller described a package or a neighborly errand and did not ask for anything sensitive.",
  },
  {
    id: "social",
    test: /\bcoffee\b|\bdinner\b|\blunch\b|catch up/i,
    reason: "The caller made an ordinary social plan and did not apply pressure or ask for money.",
  },
];

export function detectBenign(text: string): { id: string; reason: string } | null {
  const hit = BENIGN.find((b) => b.test.test(text));
  return hit ? { id: hit.id, reason: hit.reason } : null;
}

export function isVagueUrgent(text: string): boolean {
  return /right now|immediately|has to be now|within the hour|\burgent\b|as soon as possible/i.test(text);
}
