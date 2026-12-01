import type { DataFreshnessStatus } from "@/lib/types/geo";

export type FacilitySubcategory =
  | "general_hospital"
  | "emergency_department"
  | "specialized_hospital"
  | "clinic"
  | "pharmacy"
  | "ambulance"
  | "police"
  | "fire_rescue"
  | "roadside"
  | "tourist_assistance"
  | "hospital_entrance"
  | "government_department"
  | "other";

export type ContactType =
  | "national_emergency"
  | "department_emergency"
  | "hospital_emergency_department"
  | "general_reception"
  | "police_control_room"
  | "ambulance"
  | "administrative_office"
  | "customer_assistance"
  | "unknown_purpose";

export type ContactVerificationStatus =
  | "officially_verified"
  | "provider_listed"
  | "community_listed"
  | "verification_pending"
  | "conflicting"
  | "outdated"
  | "unavailable";

export interface JurisdictionInfo {
  countryCode: string;
  country?: string;
  state?: string;
  district?: string;
  city?: string;
  local?: string;
}

export interface FacilityContactRecord {
  facilityId: string;
  facilityName: string;
  departmentName?: string;
  category: FacilitySubcategory;
  phoneNumber: string;
  normalizedPhoneNumber: string;
  internationalPhoneNumber: string;
  contactType: ContactType;
  contactPurpose: string;
  countryCode: string;
  jurisdiction: JurisdictionInfo;
  sourceProvider: string;
  sourceUrl: string | null;
  sourceEvidence?: string;
  verificationStatus: ContactVerificationStatus;
  retrievedAt: string;
  verifiedAt?: string;
  operatingHours?: string;
  dialingInstructions?: string;
}

export interface FacilityEnrichmentResult {
  facilityId: string;
  facilityName: string;
  category: FacilitySubcategory;
  address: string | null;
  website: string | null;
  openingHours: string | null;
  operator: string | null;
  emergencyDepartment: "yes" | "no" | "unconfirmed";
  contacts: FacilityContactRecord[];
  primaryContact: FacilityContactRecord | null;
  hasConflict: boolean;
  conflictSummary?: string;
  freshness: DataFreshnessStatus;
  providersChecked: string[];
  retrievedAt: string;
}
