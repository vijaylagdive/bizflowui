import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { catchError, debounceTime, distinctUntilChanged, EMPTY, map, Observable, of, Subject, switchMap } from 'rxjs';
import { Account } from '../accounts/account.model';
import { AccountService } from '../accounts/account.service';
import { ListQuery, PageResult, monthToDate } from '../../shared/list-page';
import { CashbookEntry, CashbookParty } from './cashbook.model';
import { CashbookService } from './cashbook.service';

interface PartyOption {
  value: string;
  label: string;
  name: string;
  partyId: number | null;
  source: string | null;
}

@Component({
  selector: 'app-cashbook',
  imports: [ReactiveFormsModule, DatePipe, DecimalPipe],
  templateUrl: './cashbook.html',
  styleUrl: './cashbook.scss',
})
export class Cashbook implements OnInit {
  private readonly formBuilder = inject(FormBuilder);
  private readonly cashbooksApi = inject(CashbookService);
  private readonly accountsApi = inject(AccountService);

  private readonly range = monthToDate();

  protected readonly entries = signal<CashbookEntry[]>([]);
  protected readonly availableCash = signal(0);
  protected readonly accounts = signal<Account[]>([]);
  protected readonly parties = signal<CashbookParty[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadingAccounts = signal(true);
  protected readonly saving = signal(false);
  protected readonly showForm = signal(false);
  protected readonly editingId = signal<number | null>(null);
  protected readonly pendingDeleteId = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly page = signal(0);
  protected readonly pageSize = signal(20);
  protected readonly totalElements = signal(0);
  protected readonly totalPages = signal(0);
  private readonly search$ = new Subject<void>();

  protected readonly filters = this.formBuilder.group({
    fromDate: [this.range.fromDate],
    toDate: [this.range.toDate],
    transactionType: [''],
    fromTo: [''],
  });

  protected readonly form = this.formBuilder.group({
    date: [this.today(), Validators.required],
    transactionType: ['receipt', Validators.required],
    accountId: [null as number | null, Validators.required],
    fromTo: [null as string | null, Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    remark: ['', Validators.required],
  });

  constructor() {
    this.filters.controls.fromTo.valueChanges
      .pipe(
        debounceTime(250),
        map((value) => (value ?? '').trim()),
        distinctUntilChanged(),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        this.page.set(0);
        this.search$.next();
      });

    this.search$
      .pipe(
        switchMap(() => this.fetchPage(true)),
        takeUntilDestroyed(),
      )
      .subscribe((page) => this.applyPage(page));
  }

  ngOnInit(): void {
    this.loadAvailableCash();
    this.loadEntries();
    this.accountsApi.getAccounts().subscribe({
      next: (accounts) => {
        this.accounts.set(accounts);
        this.loadingAccounts.set(false);
      },
      error: () => {
        this.error.set('Could not load accounts.');
        this.loadingAccounts.set(false);
      },
    });
    this.cashbooksApi.getParties().subscribe({
      next: (parties) => this.parties.set(parties),
      error: () => this.error.set('Could not load parties.'),
    });
  }

  protected isPayment(entry: CashbookEntry): boolean {
    return entry.transactionType.trim().toLowerCase() === 'payment';
  }

  protected isReceipt(entry: CashbookEntry): boolean {
    return entry.transactionType.trim().toLowerCase() === 'receipt';
  }

  protected partyOptions(): PartyOption[] {
    const parties = this.parties().map((party) => ({
      value: `${party.source}:${party.id}`,
      label: `${party.name} (${party.partyType})`,
      name: party.name,
      partyId: party.id,
      source: party.source,
    }));
    return [...parties, { value: 'other', label: 'Other', name: 'Other', partyId: null, source: null }];
  }

  protected openForm(): void {
    this.editingId.set(null);
    this.pendingDeleteId.set(null);
    this.form.reset({
      date: this.today(),
      transactionType: 'receipt',
      accountId: null,
      fromTo: null,
      amount: null,
      remark: '',
    });
    this.error.set(null);
    this.showForm.set(true);
  }

  protected edit(entry: CashbookEntry): void {
    const transactionType = entry.transactionType.toLowerCase() === 'payment' ? 'payment' : 'receipt';
    this.editingId.set(entry.id);
    this.pendingDeleteId.set(null);
    this.form.reset({
      date: entry.date.slice(0, 10),
      transactionType,
      accountId: entry.accountId,
      fromTo: this.partyValue(entry),
      amount: entry.amount,
      remark: entry.remark,
    });
    this.error.set(null);
    this.showForm.set(true);
  }

  protected cancel(): void {
    this.editingId.set(null);
    this.showForm.set(false);
  }

  protected askDelete(id: number): void {
    this.pendingDeleteId.set(id);
  }

  protected cancelDelete(): void {
    this.pendingDeleteId.set(null);
  }

  protected confirmDelete(entry: CashbookEntry): void {
    this.saving.set(true);
    this.error.set(null);
    this.cashbooksApi.deleteCashbook(entry.id).subscribe({
      next: () => {
        if (this.editingId() === entry.id) {
          this.cancel();
        }
        this.pendingDeleteId.set(null);
        this.saving.set(false);
        this.loadAvailableCash();
        this.loadEntries();
      },
      error: (error: HttpErrorResponse) => {
        this.error.set(this.errorMessage(error, 'Could not delete the transaction.'));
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
    const party = this.partyOptions().find((option) => option.value === value.fromTo);
    if (!party) {
      this.error.set('Select who the transaction is from or to.');
      return;
    }

    const entry = {
      date: value.date ?? '',
      transactionType: value.transactionType ?? 'receipt',
      accountId: Number(value.accountId),
      fromTo: party.partyId === null ? 'Other' : party.name,
      partyId: party.partyId,
      partySource: party.source,
      amount: Number(value.amount),
      remark: value.remark?.trim() ?? '',
    };
    const editingId = this.editingId();
    const request =
      editingId === null
        ? this.cashbooksApi.createCashbook(entry)
        : this.cashbooksApi.updateCashbook(editingId, entry);
    this.saving.set(true);
    this.error.set(null);
    request.subscribe({
      next: () => {
        this.cancel();
        this.saving.set(false);
        if (editingId === null) {
          this.page.set(0);
        }
        this.loadAvailableCash();
        this.loadEntries();
      },
      error: (error: HttpErrorResponse) => {
        this.error.set(
          this.errorMessage(
            error,
            editingId === null ? 'Could not save the transaction.' : 'Could not update the transaction.',
          ),
        );
        this.saving.set(false);
      },
    });
  }

  protected applyFilters(): void {
    this.page.set(0);
    this.loadEntries();
  }

  protected previousPage(): void {
    if (this.page() === 0) {
      return;
    }
    this.page.update((current) => current - 1);
    this.loadEntries();
  }

  protected nextPage(): void {
    if (this.page() + 1 >= this.totalPages()) {
      return;
    }
    this.page.update((current) => current + 1);
    this.loadEntries();
  }

  protected changePageSize(value: string): void {
    const size = Number(value);
    if (!Number.isFinite(size) || size <= 0) {
      return;
    }
    this.pageSize.set(size);
    this.page.set(0);
    this.loadEntries();
  }

  protected resultSummary(): string {
    const total = this.totalElements();
    if (total === 0) {
      return '0 results';
    }
    const start = this.page() * this.pageSize() + 1;
    const end = Math.min(total, (this.page() + 1) * this.pageSize());
    return `${start}–${end} of ${total}`;
  }

  private loadEntries(): void {
    this.search$.next();
  }

  private loadAvailableCash(): void {
    this.cashbooksApi.getAvailableCash().subscribe({
      next: (balance) => this.availableCash.set(Number(balance.availableCash || 0)),
      error: () => this.error.set('Could not load available cash.'),
    });
  }

  private fetchPage(allowStepBack: boolean): Observable<PageResult<CashbookEntry>> {
    this.loading.set(true);
    return this.cashbooksApi.getCashbooks(this.listQuery()).pipe(
      switchMap((page) => {
        if (allowStepBack && page.content.length === 0 && this.page() > 0) {
          this.page.update((current) => current - 1);
          return this.cashbooksApi.getCashbooks(this.listQuery());
        }
        return of(page);
      }),
      catchError(() => {
        this.error.set('Could not load cashbook transactions.');
        this.loading.set(false);
        return EMPTY;
      }),
    );
  }

  private listQuery(): ListQuery {
    const filters = this.filters.getRawValue();
    return {
      page: this.page(),
      size: this.pageSize(),
      fromDate: filters.fromDate,
      toDate: filters.toDate,
      transactionType: filters.transactionType,
      fromTo: filters.fromTo,
    };
  }

  private applyPage(page: PageResult<CashbookEntry>): void {
    this.entries.set(page.content);
    this.totalElements.set(page.totalElements);
    this.totalPages.set(page.totalPages);
    if (page.number !== null) {
      this.page.set(page.number);
    }
    this.loading.set(false);
  }

  private partyValue(entry: CashbookEntry): string {
    if (entry.partyId == null) {
      return 'other';
    }
    const source =
      entry.partySource ?? (entry.transactionType.toLowerCase() === 'payment' ? 'vendor' : 'customer');
    const exact = `${source}:${entry.partyId}`;
    if (this.partyOptions().some((party) => party.value === exact)) {
      return exact;
    }
    return this.partyOptions().find((party) => party.name === entry.fromTo)?.value ?? 'other';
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
}
