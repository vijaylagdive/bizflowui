import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { VendorLedgerService } from '../vendor-ledger/vendor-ledger.service';
import { CustomerLedgerService } from '../customer-ledger/customer-ledger.service';
import { downloadLedgerCsv, downloadLedgerPdf } from './ledger-parties.export';

interface PartyRow {
  id: number;
  name: string;
  currentBalance: number;
}

@Component({
  selector: 'app-ledger-parties',
  imports: [DecimalPipe, RouterLink, ReactiveFormsModule],
  templateUrl: './ledger-parties.html',
  styleUrl: './ledger-parties.scss',
})
export class LedgerParties {
  private readonly route = inject(ActivatedRoute);
  private readonly vendorsApi = inject(VendorLedgerService);
  private readonly customersApi = inject(CustomerLedgerService);

  protected readonly party = signal<'vendor' | 'customer'>('vendor');
  protected readonly parties = signal<PartyRow[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly downloadOpen = signal(false);
  protected readonly filter = new FormControl('', { nonNullable: true });
  protected readonly query = signal('');
  protected readonly totalAmount = computed(() =>
    this.parties().reduce((sum, row) => sum + Number(row.currentBalance || 0), 0),
  );
  protected readonly visibleParties = computed(() => {
    const name = this.query().trim().toLowerCase();
    if (!name) {
      return this.parties();
    }
    return this.parties().filter((row) => row.name.toLowerCase().includes(name));
  });
  private loadId = 0;

  constructor() {
    this.route.data.pipe(takeUntilDestroyed()).subscribe((data) => {
      const party = data['party'] === 'customer' ? 'customer' : 'vendor';
      this.party.set(party);
      this.downloadOpen.set(false);
      this.query.set('');
      this.filter.setValue('', { emitEvent: false });
      this.load(party);
    });

    this.filter.valueChanges.pipe(takeUntilDestroyed()).subscribe((value) => {
      this.query.set(value);
    });
  }

  protected toggleDownload(): void {
    this.downloadOpen.update((open) => !open);
  }

  protected download(format: 'pdf' | 'csv'): void {
    this.downloadOpen.set(false);
    const vendor = this.party() === 'vendor';
    const nameHeader = vendor ? 'Vendor Name' : 'Customer Name';
    const amountHeader = vendor ? 'Payable' : 'Receivable';
    const filename = vendor ? 'vendor-ledgers' : 'customer-ledgers';
    const rows = this.visibleParties().map((row) => ({
      name: row.name,
      amount: Number(row.currentBalance || 0),
    }));
    if (format === 'csv') {
      downloadLedgerCsv(`${filename}.csv`, nameHeader, amountHeader, rows);
      return;
    }
    downloadLedgerPdf(`${filename}.pdf`, vendor ? 'Vendor ledgers' : 'Customer ledgers', nameHeader, amountHeader, rows);
  }

  private load(party: 'vendor' | 'customer'): void {
    const loadId = ++this.loadId;
    this.loading.set(true);
    this.error.set(null);
    if (party === 'vendor') {
      this.vendorsApi.getVendorLedgers().subscribe({
        next: (vendors) => {
          if (loadId !== this.loadId) {
            return;
          }
          this.parties.set(
            this.uniqueParties(
              vendors.map((vendor) => ({
                id: vendor.vendorId,
                name: vendor.vendorName,
                currentBalance: vendor.balance,
              })),
            ),
          );
          this.loading.set(false);
        },
        error: () => {
          if (loadId !== this.loadId) {
            return;
          }
          this.error.set('Could not load vendors.');
          this.loading.set(false);
        },
      });
      return;
    }

    this.customersApi.getCustomerLedgers().subscribe({
      next: (customers) => {
        if (loadId !== this.loadId) {
          return;
        }
        this.parties.set(
          this.uniqueParties(
            customers.map((customer) => ({
              id: customer.customerId,
              name: customer.customerName,
              currentBalance: customer.balance,
            })),
          ),
        );
        this.loading.set(false);
      },
      error: () => {
        if (loadId !== this.loadId) {
          return;
        }
        this.error.set('Could not load customers.');
        this.loading.set(false);
      },
    });
  }

  private uniqueParties(rows: PartyRow[]): PartyRow[] {
    const byId = new Map<number, PartyRow>();
    for (const row of rows) {
      byId.set(row.id, row);
    }
    return [...byId.values()];
  }
}
