export const PARTY_TYPES = ['Customer', 'Vendor', 'Landlord', 'Employee', 'Other'] as const;

export type PartyType = (typeof PARTY_TYPES)[number];

export interface PaymentParty {
  partyId: number;
  partyName: string;
  address: string | null;
  contactNo: string | null;
  stateCode: string | null;
  partyType: PartyType;
}

export interface PaymentPartyRequest {
  partyName: string;
  address: string;
  contactNo: string;
  stateCode: string;
  partyType: string;
}
