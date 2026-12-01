const EMERGENCY_SHORT_CODES = new Set([
  "100", "101", "102", "103", "104", "108", "1098", "110", "112", "119",
  "1363", "14416", "14446", "14567", "15", "17", "18", "181", "1930",
  "911", "995", "997", "998", "999", "000",
]);

const COUNTRY_CALLING_CODES: Record<string, string> = {
  IN: "91",
  US: "1",
  CA: "1",
  GB: "44",
  AU: "61",
  DE: "49",
  FR: "33",
  JP: "81",
  AE: "971",
  SG: "65",
};

export function isEmergencyShortCode(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  return EMERGENCY_SHORT_CODES.has(digits);
}

export interface NormalizedPhone {
  raw: string;
  normalized: string;
  international: string;
  isShortCode: boolean;
  valid: boolean;
}

export function normalizePhoneNumber(raw: string, countryCode = "IN"): NormalizedPhone {
  const cleaned = raw.replace(/\(Fax\)/gi, "").trim().split(/[;/,]/)[0]?.trim() ?? "";
  const compact = cleaned.replace(/[\s().-]/g, "");

  if (!compact || !/^\+?\d{2,15}$/.test(compact)) {
    return { raw: cleaned, normalized: "", international: "", isShortCode: false, valid: false };
  }

  // Never prepend a country calling code to emergency short codes
  if (!compact.startsWith("+") && EMERGENCY_SHORT_CODES.has(compact)) {
    return {
      raw: cleaned,
      normalized: compact,
      international: compact,
      isShortCode: true,
      valid: true,
    };
  }

  if (compact.startsWith("+")) {
    return {
      raw: cleaned,
      normalized: compact,
      international: compact,
      isShortCode: false,
      valid: /^\+\d{7,15}$/.test(compact),
    };
  }

  const cc = COUNTRY_CALLING_CODES[countryCode.toUpperCase()];
  if (cc && compact.startsWith(cc) && compact.length >= cc.length + 7) {
    const intl = `+${compact}`;
    return { raw: cleaned, normalized: intl, international: intl, isShortCode: false, valid: true };
  }

  // Strip leading trunk 0 for national numbers when country code is known
  const national = compact.startsWith("0") ? compact.slice(1) : compact;
  if (cc && /^\d{7,12}$/.test(national)) {
    const intl = `+${cc}${national}`;
    return { raw: cleaned, normalized: intl, international: intl, isShortCode: false, valid: true };
  }

  return {
    raw: cleaned,
    normalized: compact,
    international: compact,
    isShortCode: false,
    valid: /^\d{7,15}$/.test(compact),
  };
}
