export interface CashbookEntry {
  id: number;
  date: string;
  transactionType: string;
  accountId: number;
  account: string;
  fromTo: string;
  partyId: number | null;
  partySource?: string | null;
  amount: number;
  balance: number;
  remark: string;
}

export interface CashbookBalance {
  availableCash: number;
}

export interface CashbookParty {
  id: number;
  name: string;
  source: 'customer' | 'vendor' | 'paymentParty';
  partyType: string;
}

export interface CreateCashbookRequest {
  date: string;
  transactionType: string;
  accountId: number;
  fromTo: string;
  partyId: number | null;
  partySource?: string | null;
  amount: number;
  remark: string;
}
