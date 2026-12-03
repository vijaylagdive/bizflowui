import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { PaymentParty, PaymentPartyRequest } from './payment-party.model';

@Injectable({ providedIn: 'root' })
export class PaymentPartyService {
  private readonly http = inject(HttpClient);

  getParties(): Observable<PaymentParty[]> {
    return this.http.get<PaymentParty[]>('/api/payment-parties');
  }

  createParty(party: PaymentPartyRequest): Observable<PaymentParty> {
    return this.http.post<PaymentParty>('/api/payment-parties', party);
  }

  updateParty(partyId: number, party: PaymentPartyRequest): Observable<PaymentParty> {
    return this.http.put<PaymentParty>(`/api/payment-parties/${partyId}`, party);
  }

  deleteParty(partyId: number): Observable<void> {
    return this.http.delete<void>(`/api/payment-parties/${partyId}`);
  }
}
