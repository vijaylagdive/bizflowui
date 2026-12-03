import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PARTY_TYPES, PaymentParty as PaymentPartyRecord } from './payment-party.model';
import { PaymentPartyService } from './payment-party.service';

@Component({
  selector: 'app-payment-party',
  imports: [ReactiveFormsModule],
  templateUrl: './payment-party.html',
  styleUrl: './payment-party.scss',
})
export class PaymentParty implements OnInit {
  private readonly formBuilder = inject(FormBuilder);
  private readonly partiesApi = inject(PaymentPartyService);

  protected readonly partyTypes = PARTY_TYPES;
  protected readonly parties = signal<PaymentPartyRecord[]>([]);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly showForm = signal(false);
  protected readonly editingId = signal<number | null>(null);
  protected readonly pendingDeleteId = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);

  protected readonly form = this.formBuilder.nonNullable.group({
    partyName: ['', Validators.required],
    partyType: ['', Validators.required],
    contactNo: [''],
    stateCode: [''],
    address: [''],
  });

  ngOnInit(): void {
    this.loadParties();
  }

  protected openForm(): void {
    this.editingId.set(null);
    this.pendingDeleteId.set(null);
    this.form.reset({ partyName: '', partyType: '', contactNo: '', stateCode: '', address: '' });
    this.error.set(null);
    this.showForm.set(true);
  }

  protected edit(party: PaymentPartyRecord): void {
    this.editingId.set(party.partyId);
    this.pendingDeleteId.set(null);
    this.form.setValue({
      partyName: party.partyName,
      partyType: party.partyType,
      contactNo: party.contactNo ?? '',
      stateCode: party.stateCode ?? '',
      address: party.address ?? '',
    });
    this.error.set(null);
    this.showForm.set(true);
  }

  protected cancel(): void {
    this.form.reset({ partyName: '', partyType: '', contactNo: '', stateCode: '', address: '' });
    this.editingId.set(null);
    this.showForm.set(false);
  }

  protected askDelete(partyId: number): void {
    this.pendingDeleteId.set(partyId);
  }

  protected cancelDelete(): void {
    this.pendingDeleteId.set(null);
  }

  protected confirmDelete(party: PaymentPartyRecord): void {
    this.saving.set(true);
    this.error.set(null);
    this.partiesApi.deleteParty(party.partyId).subscribe({
      next: () => {
        if (this.editingId() === party.partyId) {
          this.cancel();
        }
        this.pendingDeleteId.set(null);
        this.saving.set(false);
        this.loadParties();
      },
      error: (error: HttpErrorResponse) => {
        this.error.set(this.errorMessage(error, 'Could not delete the party.'));
        this.saving.set(false);
      },
    });
  }

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const value = this.form.getRawValue();
    const party = {
      partyName: value.partyName.trim(),
      partyType: value.partyType,
      contactNo: value.contactNo.trim(),
      stateCode: value.stateCode.trim(),
      address: value.address.trim(),
    };
    const editingId = this.editingId();
    const request =
      editingId === null
        ? this.partiesApi.createParty(party)
        : this.partiesApi.updateParty(editingId, party);
    this.saving.set(true);
    this.error.set(null);
    request.subscribe({
      next: () => {
        this.cancel();
        this.saving.set(false);
        this.loadParties();
      },
      error: (error: HttpErrorResponse) => {
        this.error.set(
          this.errorMessage(error, editingId === null ? 'Could not add the party.' : 'Could not update the party.'),
        );
        this.saving.set(false);
      },
    });
  }

  private loadParties(): void {
    this.loading.set(true);
    this.partiesApi.getParties().subscribe({
      next: (parties) => {
        this.parties.set(parties);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Could not load parties.');
        this.loading.set(false);
      },
    });
  }

  private errorMessage(error: HttpErrorResponse, fallback: string): string {
    if (typeof error.error === 'string' && error.error.trim()) {
      return error.error;
    }
    if (error.error && typeof error.error === 'object' && 'message' in error.error) {
      const message = error.error.message;
      if (typeof message === 'string' && message.trim()) {
        return message;
      }
    }
    return fallback;
  }
}
