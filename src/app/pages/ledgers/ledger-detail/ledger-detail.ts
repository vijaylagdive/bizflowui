import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { combineLatest, forkJoin, map, of, switchMap } from 'rxjs';
import { Account } from '../../accounts/account.model';
import { AccountService } from '../../accounts/account.service';
import { CashbookService } from '../../cashbook/cashbook.service';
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
  imports: [DatePipe, DecimalPipe, RouterLink, ReactiveFormsModule],
  templateUrl: './ledger-detail.html',
  styleUrl: './ledger-detail.scss',
})
export class LedgerDetail {
  private readonly route = inject(ActivatedRoute);
  private readonly formBuilder = inject(FormBuilder);
  private readonly vendorsApi = inject(VendorService);
  private readonly customersApi = inject(CustomerService);
  private readonly vendorLedgersApi = inject(VendorLedgerService);
  private readonly customerLedgersApi = inject(CustomerLedgerService);
  private readonly accountsApi = inject(AccountService);
  private readonly cashbooksApi = inject(CashbookService);

  protected readonly party = signal<'vendor' | 'customer'>('vendor');
  protected readonly partyId = signal<number | null>(null);
  protected readonly partyName = signal('');
  protected readonly lines = signal<LedgerLine[]>([]);
  protected readonly accounts = signal<Account[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadingAccounts = signal(true);
  protected readonly saving = signal(false);
  protected readonly showForm = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly formError = signal<string | null>(null);
  protected readonly downloadOpen = signal(false);
  protected readonly form = this.formBuilder.group({
    date: [this.today(), Validators.required],
    transactionType: ['receipt', Validators.required],
    accountId: [null as number | null, Validators.required],
    fromTo: [{ value: '', disabled: true }, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    remark: ['', Validators.required],
  });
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

  protected openForm(): void {
    this.form.reset({
      date: this.today(),
      transactionType: this.party() === 'vendor' ? 'payment' : 'receipt',
      accountId: null,
      fromTo: this.partyName(),
      amount: null,
      remark: '',
    });
    this.form.controls.transactionType.disable();
    this.formError.set(null);
    this.showForm.set(true);
  }

  protected cancel(): void {
    this.showForm.set(false);
    this.formError.set(null);
  }

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const partyId = this.partyId();
    if (partyId === null) {
      this.formError.set('This ledger could not be opened.');
      return;
    }
    const value = this.form.getRawValue();
    this.saving.set(true);
    this.formError.set(null);
    this.cashbooksApi
      .createCashbook({
        date: value.date ?? '',
        transactionType: this.party() === 'vendor' ? 'payment' : 'receipt',
        accountId: Number(value.accountId),
        fromTo: this.partyName(),
        partyId,
        partySource: this.party() === 'vendor' ? 'vendor' : 'customer',
        amount: Number(value.amount),
        remark: value.remark?.trim() ?? '',
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.cancel();
          this.reloadLedger();
        },
        error: (error: HttpErrorResponse) => {
          this.formError.set(this.errorMessage(error, 'Could not save the transaction.'));
          this.saving.set(false);
        },
      });
  }

  constructor() {
    this.accountsApi.getAccounts().subscribe({
      next: (accounts) => {
        this.accounts.set(accounts);
        this.loadingAccounts.set(false);
      },
      error: () => {
        this.formError.set('Could not load accounts.');
        this.loadingAccounts.set(false);
      },
    });

    combineLatest([this.route.data, this.route.paramMap])
      .pipe(
        switchMap(([data, params]) => {
          const party = data['party'] === 'customer' ? 'customer' : 'vendor';
          const partyId = Number(params.get('partyId'));
          this.party.set(party);
          this.partyId.set(Number.isFinite(partyId) ? partyId : null);
          this.downloadOpen.set(false);
          this.showForm.set(false);
          this.formError.set(null);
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

  private reloadLedger(): void {
    const party = this.party();
    const partyId = this.partyId();
    if (partyId === null) {
      return;
    }
    const request =
      party === 'vendor'
        ? this.vendorLedgersApi.getVendorLedger(partyId).pipe(
            map((entries) =>
              entries.map((entry) => ({
                id: entry.id,
                date: entry.date,
                type: entry.type,
                reference: entry.purchaseOrderId == null ? '' : String(entry.purchaseOrderId),
                debit: entry.debit,
                credit: entry.credit,
                balance: entry.balance,
              })),
            ),
          )
        : this.customerLedgersApi.getCustomerLedger(partyId).pipe(
            map((entries) =>
              entries.map((entry) => ({
                id: entry.id,
                date: entry.date,
                type: entry.type,
                reference: entry.saleOrderNo,
                debit: entry.debit,
                credit: entry.credit,
                balance: entry.balance,
              })),
            ),
          );
    request.subscribe({
      next: (lines) => this.lines.set(lines),
      error: () => this.error.set('Could not load the ledger.'),
    });
  }

  private today(): string {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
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
