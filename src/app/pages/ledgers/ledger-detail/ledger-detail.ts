import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { combineLatest, forkJoin, map, of, switchMap } from 'rxjs';
import { CustomerService } from '../../customers/customer.service';
import { VendorService } from '../../vendors/vendor.service';
import { CustomerLedgerService } from '../customer-ledger/customer-ledger.service';
import { downloadLedgerDetailCsv, downloadLedgerDetailPdf } from '../ledger-parties/ledger-parties.export';
import { VendorLedgerService } from '../vendor-ledger/vendor-ledger.service';

interface LedgerLine {
  id: number;
  date: string;
  type: string;
  reference: string;
  debit: number;
  credit: number;
  balance: number;
}

@Component({
  selector: 'app-ledger-detail',
  imports: [DatePipe, DecimalPipe, RouterLink],
  templateUrl: './ledger-detail.html',
  styleUrl: './ledger-detail.scss',
})
export class LedgerDetail {
  private readonly route = inject(ActivatedRoute);
  private readonly vendorsApi = inject(VendorService);
  private readonly customersApi = inject(CustomerService);
  private readonly vendorLedgersApi = inject(VendorLedgerService);
  private readonly customerLedgersApi = inject(CustomerLedgerService);

  protected readonly party = signal<'vendor' | 'customer'>('vendor');
  protected readonly partyName = signal('');
  protected readonly lines = signal<LedgerLine[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly downloadOpen = signal(false);
  protected readonly outstanding = computed(() => {
    const lines = this.lines();
    if (lines.length === 0) {
      return 0;
    }
    return Number(lines[lines.length - 1].balance || 0);
  });

  protected rowClass(line: LedgerLine): string {
    switch (line.type.trim().toLowerCase()) {
      case 'sale':
        return 'row--sale';
      case 'receipt':
        return 'row--receipt';
      case 'purchase':
        return 'row--purchase';
      case 'payment':
        return 'row--payment';
      default:
        return '';
    }
  }

  protected showDebit(line: LedgerLine): boolean {
    return line.type.trim().toLowerCase() !== 'receipt';
  }

  protected showCredit(line: LedgerLine): boolean {
    return line.type.trim().toLowerCase() !== 'sale';
  }

  protected toggleDownload(): void {
    this.downloadOpen.update((open) => !open);
  }

  protected download(format: 'pdf' | 'csv'): void {
    this.downloadOpen.set(false);
    const vendor = this.party() === 'vendor';
    const referenceHeader = vendor ? 'Purchase order' : 'Sales order';
    const slug = this.fileSlug(this.partyName());
    const filename = `${vendor ? 'vendor' : 'customer'}-ledger-${slug}`;
    const rows = this.lines().map((line) => ({
      date: this.formatDate(line.date),
      type: line.type,
      reference: line.reference ?? '',
      debit: Number(line.debit || 0),
      credit: Number(line.credit || 0),
      balance: Number(line.balance || 0),
    }));
    if (format === 'csv') {
      downloadLedgerDetailCsv(`${filename}.csv`, referenceHeader, rows);
      return;
    }
    const amountLabel = vendor ? 'Payable' : 'Receivable';
    downloadLedgerDetailPdf(
      `${filename}.pdf`,
      vendor ? 'Vendor ledger' : 'Customer ledger',
      `${this.partyName()}    ${amountLabel} ${this.outstanding().toFixed(2)}`,
      referenceHeader,
      rows,
    );
  }

  constructor() {
    combineLatest([this.route.data, this.route.paramMap])
      .pipe(
        switchMap(([data, params]) => {
          const party = data['party'] === 'customer' ? 'customer' : 'vendor';
          const partyId = Number(params.get('partyId'));
          this.party.set(party);
          this.downloadOpen.set(false);
          this.loading.set(true);
          this.error.set(null);
          this.partyName.set('');
          this.lines.set([]);

          if (!Number.isFinite(partyId)) {
            return of({ name: '', lines: [] as LedgerLine[], invalid: true });
          }

          if (party === 'vendor') {
            return forkJoin({
              vendors: this.vendorsApi.getVendors(),
              entries: this.vendorLedgersApi.getVendorLedger(partyId),
            }).pipe(
              map(({ vendors, entries }) => ({
                invalid: false,
                name:
                  vendors.find((vendor) => vendor.vendorId === partyId)?.name ??
                  entries[0]?.vendorName ??
                  'Vendor',
                lines: entries.map((entry) => ({
                  id: entry.id,
                  date: entry.date,
                  type: entry.type,
                  reference: entry.purchaseOrderId == null ? '' : String(entry.purchaseOrderId),
                  debit: entry.debit,
                  credit: entry.credit,
                  balance: entry.balance,
                })),
              })),
            );
          }

          return forkJoin({
            customers: this.customersApi.getCustomers(),
            entries: this.customerLedgersApi.getCustomerLedger(partyId),
          }).pipe(
            map(({ customers, entries }) => ({
              invalid: false,
              name:
                customers.find((customer) => customer.customerId === partyId)?.name ??
                entries[0]?.customerName ??
                'Customer',
              lines: entries.map((entry) => ({
                id: entry.id,
                date: entry.date,
                type: entry.type,
                reference: entry.saleOrderNo,
                debit: entry.debit,
                credit: entry.credit,
                balance: entry.balance,
              })),
            })),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe({
        next: (result) => {
          if (result.invalid) {
            this.error.set('This ledger could not be opened.');
            this.loading.set(false);
            return;
          }
          this.partyName.set(result.name);
          this.lines.set(result.lines);
          this.loading.set(false);
        },
        error: () => {
          this.error.set('Could not load the ledger.');
          this.loading.set(false);
        },
      });
  }

  private formatDate(value: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (!match) {
      return value;
    }
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${Number(match[3])} ${months[Number(match[2]) - 1]} ${match[1]}`;
  }

  private fileSlug(name: string): string {
    const slug = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    return slug || 'ledger';
  }
}
